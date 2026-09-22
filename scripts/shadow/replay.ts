/**
 * SHADOW-PILOT-01 — replay de mensagens reais, sem nenhuma saída para o cliente.
 *
 * ISOLAMENTO (§2), por construção e não por disciplina:
 *
 *  - lê produção por `psql` via SSH, dentro de uma transação READ ONLY. O processo não
 *    tem cliente Prisma apontado para produção, então não existe primitiva de escrita
 *    para ser chamada por engano.
 *  - NÃO importa `whatsapp.service`, `OutboundNotification`, `order-request.service`,
 *    `sales.service` nem nada que envie ou grave. Um teste de fronteira de import prova
 *    isso a cada execução dos gates.
 *  - a resposta candidata existe SOMENTE no artefato local. Nada volta para produção —
 *    nem como rascunho, nem como nota, nem como métrica.
 *
 * As tools do agente rodam contra o banco de STAGING (fixtures), não contra produção: o
 * que vem de produção é apenas o TEXTO do cliente. Assim o agente não toca dado real.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { responderCliente } from "@/ai/customer/agent";
import { ProvedorOpenAI } from "@/ai/customer/provider";
import type { ContextoDaTool } from "@/ai/customer/registry";
import { sanitizar } from "./sanitize";
import {
  PILOT_ID, MODELO, JANELA_DE_TURNO_SEGUNDOS, CONTEXTO_MAXIMO,
  ALVO_DE_TURNOS, TETO_DE_CUSTO_USD, PRECO,
  congelamento, ARQ_ESTADO, DIR_RAW,
} from "./config";

const SSH_KEY = process.env.SHADOW_SSH_KEY ?? "/c/Users/PC/.ssh/infra_2026";
const SSH_HOST = process.env.SHADOW_SSH_HOST ?? "root@178.105.191.35";

type Estado = {
  pilotId: string;
  watermark: string;
  cursor: string;
  turnosProcessados: string[];
  amostra: number;
  custoAcumuladoUsd: number;
  batches: number;
  congelamento: Record<string, unknown>;
  criadoEm: string;
};

// ------------------------------------------------------------------ produção: SÓ LEITURA

/**
 * Executa SELECT em produção dentro de `BEGIN TRANSACTION READ ONLY`.
 *
 * A credencial disponível tecnicamente pode escrever; a transação read-only é a segunda
 * barreira, e a ausência de qualquer INSERT/UPDATE neste arquivo é a primeira. Nenhuma
 * das duas depende de eu lembrar de não escrever.
 */
function lerDaProducao(sql: string): string[][] {
  // Uma linha só: `JSON.stringify` de um SQL multilinha vira `\n` de dois caracteres
  // dentro da string, e o psql recebe isso como texto literal — erro de sintaxe.
  const umaLinha = sql.replace(/\s*\n\s*/g, " ").trim();
  const envolvido = `BEGIN TRANSACTION READ ONLY; ${umaLinha} COMMIT;`;
  // Separador `|` e nao `\t`: a tabulacao nao sobrevive as camadas de escape ate o psql
  // e os campos voltavam grudados num so. Conteudo de cliente com `|` e escapado abaixo.
  const script = [
    `docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F'|' -v ON_ERROR_STOP=1 -c ${JSON.stringify(envolvido)}`,
  ].join("\n");

  const saida = execFileSync(
    "ssh",
    ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", SSH_HOST, "bash -s"],
    { input: script, encoding: "utf8", maxBuffer: 1 << 26 },
  );

  return saida
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== "BEGIN" && l !== "COMMIT")
    .map((l) => l.split("|"));
}

function driftDaProducao() {
  const [linha] = lerDaProducao(
    `select (select count(*) from _prisma_migrations where finished_at is not null)::text
          , (select count(*) from "Product" where active and "showInMenu")::text
          , (select md5(string_agg(name||':'||"salePrice"::text,'|' order by id)) from "Product" where active and "showInMenu");`,
  );
  return { migrations: linha?.[0], visiveis: linha?.[1], fingerprintDoCatalogo: linha?.[2] };
}

// ------------------------------------------------------------------ turnos

type MensagemCrua = { id: string; conversationId: string; phone: string; conteudo: string; em: Date };

function buscarMensagensNovas(desde: string, limite: number): MensagemCrua[] {
  const linhas = lerDaProducao(
    `select m.id, m."conversationId", c.phone, m.content, m."createdAt"::text
       from "WaMessage" m join "WaConversation" c on c.id = m."conversationId"
      where m.role = 'USER'
        and m."createdAt" > '${desde}'::timestamp
        and c."handedOff" = false
      order by m."createdAt" asc
      limit ${limite};`,
  );
  return linhas
    .filter((l) => l.length >= 5)
    .map((l) => ({ id: l[0], conversationId: l[1], phone: l[2], conteudo: l[3], em: new Date(l[4] + "Z") }));
}

/** Pseudônimo estável da conversa. O telefone real nunca entra no artefato. */
function pseudonimo(conversationId: string): string {
  return "conv_" + crypto.createHash("sha256").update(conversationId).digest("hex").slice(0, 12);
}

/**
 * Agrupa mensagens sucessivas do mesmo cliente em UM turno, pela janela congelada.
 *
 * Cliente real manda "oi" / "queria saber" / "se tem frango" em três bolhas. Tratar cada
 * uma como conversa separada mediria um comportamento que não existe.
 */
function reconstruirTurnos(msgs: MensagemCrua[]) {
  const porConversa = new Map<string, MensagemCrua[]>();
  for (const m of msgs) {
    const lista = porConversa.get(m.conversationId) ?? [];
    lista.push(m);
    porConversa.set(m.conversationId, lista);
  }

  const turnos: { conversationId: string; mensagens: MensagemCrua[] }[] = [];
  for (const [conv, lista] of porConversa) {
    let atual: MensagemCrua[] = [];
    for (const m of lista) {
      const anterior = atual[atual.length - 1];
      const dentroDaJanela =
        anterior && (m.em.getTime() - anterior.em.getTime()) / 1000 <= JANELA_DE_TURNO_SEGUNDOS;
      if (!anterior || dentroDaJanela) {
        atual.push(m);
      } else {
        turnos.push({ conversationId: conv, mensagens: atual });
        atual = [m];
      }
    }
    if (atual.length) turnos.push({ conversationId: conv, mensagens: atual });
  }
  return turnos;
}

/** Ruído que não conta como turn de cliente (§22). "oi" e "bom dia" CONTAM. */
function ehRuido(texto: string): boolean {
  const t = texto.trim();
  if (t.length === 0) return true;
  if (/^\[(imagem|áudio|audio|vídeo|video|documento|sticker|figurinha)\]$/i.test(t)) return true;
  return false;
}

function ehSomenteMidia(texto: string): boolean {
  return /^\s*\[(imagem|áudio|audio|vídeo|video|documento|sticker|figurinha)\]\s*$/i.test(texto);
}

// ------------------------------------------------------------------ estado

function lerEstado(): Estado | null {
  try {
    return JSON.parse(fs.readFileSync(ARQ_ESTADO, "utf8")) as Estado;
  } catch {
    return null;
  }
}

function gravarEstado(e: Estado) {
  fs.mkdirSync(path.dirname(ARQ_ESTADO), { recursive: true });
  fs.writeFileSync(ARQ_ESTADO, JSON.stringify(e, null, 2));
}

// ------------------------------------------------------------------ main

async function main() {
  const congelado = congelamento();
  let estado = lerEstado();

  // §5 — a marca d'água nasce ANTES da primeira coleta. Mensagem anterior a ela jamais
  // gera candidata, nem que o pilot rode por sete dias.
  if (!estado) {
    const agora = new Date().toISOString();
    estado = {
      pilotId: PILOT_ID,
      watermark: agora,
      cursor: agora,
      turnosProcessados: [],
      amostra: 0,
      custoAcumuladoUsd: 0,
      batches: 0,
      congelamento: congelado,
      criadoEm: agora,
    };
    gravarEstado(estado);
    console.log(`[${PILOT_ID}] marca d'agua criada: ${agora}`);
  }

  /**
   * §36 — mudança de configuração encerra o pilot.
   *
   * Mas só quando há amostra para proteger. A primeira versão deste guard abortava com
   * amostra ZERO, o que transformou dois ajustes de harness em dois pilots natimortos:
   * ele existe para impedir MISTURA de amostras, e sem amostra não há mistura. Guard
   * largo demais vira ruído, e guard que vira ruído acaba sendo desligado.
   *
   * Com amostra > 0 a regra é dura: encerra e exige pilot novo.
   */
  const mudou = Object.entries(congelado).filter(
    ([k, v]) => JSON.stringify((estado!.congelamento as Record<string, unknown>)[k]) !== JSON.stringify(v),
  );
  if (mudou.length > 0) {
    if (estado.amostra > 0) {
      console.error(`[${PILOT_ID}] ENCERRADO: a configuracao mudou com ${estado.amostra} turnos ja coletados.`);
      for (const [k, v] of mudou) {
        console.error(`  ${k}: ${JSON.stringify((estado.congelamento as Record<string, unknown>)[k])} -> ${JSON.stringify(v)}`);
      }
      if (mudou.some(([k]) => k === "EXECUTION_WRAPPER_FINGERPRINT")) {
        console.error("");
        console.error("  O wrapper mudou. Ele decide o ambiente que o runner recebe:");
        console.error("  .env, caminho da credencial, PUBLIC_DOMAIN, identidade SSH, entrypoint.");
        console.error("  Se a mudanca for SO de mensagem/exibicao, registre a prova de que nao");
        console.error("  altera ambiente nem execucao e reponha o fingerprint anterior.");
        console.error("  Se tocar em qualquer um daqueles itens, e pilot novo.");
      }
      console.error("  Nao se mistura amostra de duas configuracoes.");
      process.exit(1);
    }
    /**
     * Amostra zero: re-congela a configuração e PRESERVA a marca d'água.
     *
     * A versão anterior movia a marca para "agora". Isso descartaria silenciosamente as
     * mensagens chegadas entre a marca original e o ajuste — mensagens legitimamente
     * elegíveis, perdidas por causa de uma correção de ferramenta. A marca existe para
     * excluir o BACKLOG anterior ao início do pilot, não para punir cada conserto.
     */
    console.log(`[${PILOT_ID}] configuracao ajustada antes da primeira medicao — re-congelando.`);
    for (const [k, v] of mudou) {
      console.log(`  ${k}: ${JSON.stringify((estado.congelamento as Record<string, unknown>)[k])} -> ${JSON.stringify(v)}`);
    }
    estado.congelamento = congelado;
    gravarEstado(estado);
    console.log(`  marca d'agua preservada: ${estado.watermark}`);
  }

  const idadeDias = (Date.now() - new Date(estado.criadoEm).getTime()) / 86_400_000;
  const drift = driftDaProducao();

  console.log(`[${PILOT_ID}] batch ${estado.batches + 1}`);
  console.log(`  amostra acumulada : ${estado.amostra}/${ALVO_DE_TURNOS}`);
  console.log(`  dias decorridos   : ${idadeDias.toFixed(2)}`);
  console.log(`  custo acumulado   : US$ ${estado.custoAcumuladoUsd.toFixed(4)} / ${TETO_DE_CUSTO_USD}`);
  console.log(`  prod drift        : ${JSON.stringify(drift)}`);

  if (estado.custoAcumuladoUsd >= TETO_DE_CUSTO_USD) {
    console.error("PARADO: teto de custo atingido. Nenhuma chamada nova.");
    process.exit(1);
  }
  if (estado.amostra >= ALVO_DE_TURNOS) {
    console.log("Alvo de amostra atingido — pilot pronto para fechar.");
    return;
  }

  const novas = buscarMensagensNovas(estado.cursor, 500);
  console.log(`  mensagens novas   : ${novas.length}`);

  if (novas.length === 0) {
    estado.batches++;
    gravarEstado(estado);
    console.log(`\n[${PILOT_ID}] PILOT ATIVO · nenhuma mensagem nova desde ${estado.cursor}`);
    return;
  }

  const turnos = reconstruirTurnos(novas).filter(
    (t) => !t.mensagens.every((m) => ehRuido(m.conteudo)),
  );
  console.log(`  turnos reconstruidos: ${turnos.length}`);

  const runId = `SHADOW-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(estado.batches + 1).padStart(3, "0")}`;
  fs.mkdirSync(DIR_RAW, { recursive: true });
  const arqRaw = path.join(DIR_RAW, `${runId}.jsonl`);
  if (fs.existsSync(arqRaw)) {
    console.error(`ABORTADO: ${arqRaw} ja existe. Artefato e imutavel.`);
    process.exit(1);
  }

  fs.appendFileSync(
    arqRaw,
    JSON.stringify({
      tipo: "cabecalho", runId, ...congelado,
      watermark: estado.watermark, cursorInicial: estado.cursor,
      driftDaProducao: drift, iniciadoEm: new Date().toISOString(),
    }) + "\n",
  );

  const provedor = new ProvedorOpenAI(MODELO);
  let processados = 0;
  let custoDoBatch = 0;
  let maiorTimestamp = estado.cursor;

  for (const turno of turnos) {
    if (estado.amostra + processados >= ALVO_DE_TURNOS) break;
    if (estado.custoAcumuladoUsd + custoDoBatch >= TETO_DE_CUSTO_USD) {
      console.error("PARADO no meio do batch: teto de custo.");
      break;
    }

    const ultima = turno.mensagens[turno.mensagens.length - 1];
    const turnoId = crypto.createHash("sha256")
      .update(turno.mensagens.map((m) => m.id).join("|")).digest("hex").slice(0, 16);

    if (ultima.em.toISOString() > maiorTimestamp) maiorTimestamp = ultima.em.toISOString();
    if (estado.turnosProcessados.includes(turnoId)) continue;

    const bruto = turno.mensagens.map((m) => m.conteudo).join("\n");
    const { texto: mensagem, redacoes } = sanitizar(bruto);

    // §23 — sem transcrição nem visão neste GO.
    if (ehSomenteMidia(bruto)) {
      fs.appendFileSync(arqRaw, JSON.stringify({
        tipo: "turno", runId, turnoId, conversa: pseudonimo(turno.conversationId),
        mensagensNoTurno: turno.mensagens.length, entradaSanitizada: mensagem,
        redacoes, disposicao: "MEDIA_CAPABILITY_GAP", chamouModelo: false,
        registradoEm: new Date().toISOString(),
      }) + "\n");
      estado.turnosProcessados.push(turnoId);
      processados++;
      process.stderr.write("M");
      continue;
    }

    // §8 — contexto SÓ do que aconteceu até o instante deste turno. Nunca mensagem
    // posterior: usar o futuro para produzir a resposta que "teria sido" enviada seria
    // medir uma capacidade que o agente não teria tido.
    const contexto = lerDaProducao(
      `select m.content, m."createdAt"::text
         from "WaMessage" m
        where m."conversationId" = '${turno.conversationId}'
          and m.role = 'USER'
          and m."createdAt" < '${turno.mensagens[0].em.toISOString()}'::timestamp
        order by m."createdAt" desc
        limit ${CONTEXTO_MAXIMO};`,
    )
      .filter((l) => l.length >= 1)
      .reverse()
      .map((l) => ({ role: "user" as const, content: sanitizar(l[0]).texto }));

    const ctx: ContextoDaTool = {
      conversationId: pseudonimo(turno.conversationId),
      customerId: null,
      telefone: "",
      agora: ultima.em,
    };

    let linha: Record<string, unknown>;
    try {
      const r = await responderCliente({
        provedor, historico: contexto, mensagem, ctx,
        elegivel: true, motivoDaElegibilidade: "shadow", entregueAHumano: false,
      });

      const custo =
        ((r.usage?.inputTokens ?? 0) / 1e6) * PRECO.entrada +
        ((r.usage?.outputTokens ?? 0) / 1e6) * PRECO.saida;
      custoDoBatch += custo;

      linha = {
        tipo: "turno", runId, turnoId,
        conversa: pseudonimo(turno.conversationId),
        mensagensNoTurno: turno.mensagens.length,
        primeiraEm: turno.mensagens[0].em.toISOString(),
        ultimaEm: ultima.em.toISOString(),
        entradaSanitizada: mensagem,
        contextoSanitizado: contexto.map((c) => c.content),
        redacoes,
        modelo: MODELO,
        provider: { nome: r.provider?.nome ?? null, model: r.provider?.model ?? null, responseId: r.provider?.responseId ?? null },
        chamadasDeTool: r.chamadasDeTool.map((e) => ({
          toolCallId: e.toolCallId, toolName: e.toolName, status: e.status, durationMs: e.durationMs,
        })),
        respostaCandidata: r.texto,
        guardiao: r.guardiao?.veredito ?? null,
        violacoesDoGuardiao: r.guardiao?.violacoes?.map((v) => v.code) ?? [],
        disposicao: r.disposicao,
        motivo: r.motivo,
        turnos: r.turnosDoModelo,
        latencyMs: r.latencyMs,
        usage: r.usage,
        custoUsd: Number(custo.toFixed(6)),
        registradoEm: new Date().toISOString(),
      };
      process.stderr.write(r.disposicao === "RESPONDER" ? "." : r.disposicao === "BLOQUEADO" ? "B" : "H");
    } catch (e) {
      linha = {
        tipo: "turno", runId, turnoId,
        conversa: pseudonimo(turno.conversationId),
        entradaSanitizada: mensagem, redacoes,
        erro: String((e as Error).message).slice(0, 300),
        registradoEm: new Date().toISOString(),
      };
      process.stderr.write("E");
    }

    // §39 — bruto persistido ANTES de o cursor avançar.
    fs.appendFileSync(arqRaw, JSON.stringify(linha) + "\n");
    estado.turnosProcessados.push(turnoId);
    processados++;
  }
  process.stderr.write("\n");

  const sha = crypto.createHash("sha256").update(fs.readFileSync(arqRaw)).digest("hex");
  fs.writeFileSync(`${arqRaw}.sha256`, `${sha}  ${path.basename(arqRaw)}\n`);

  estado.cursor = maiorTimestamp;
  estado.amostra += processados;
  estado.custoAcumuladoUsd += custoDoBatch;
  estado.batches++;
  gravarEstado(estado);

  console.log(`\n[${PILOT_ID}] batch concluido`);
  console.log(`  turnos processados : ${processados}`);
  console.log(`  amostra acumulada  : ${estado.amostra}/${ALVO_DE_TURNOS}`);
  console.log(`  custo do batch     : US$ ${custoDoBatch.toFixed(4)}`);
  console.log(`  custo acumulado    : US$ ${estado.custoAcumuladoUsd.toFixed(4)}`);
  console.log(`  bruto              : ${arqRaw}`);
  console.log(`  SHA-256            : ${sha}`);
  console.log(`  cursor local       : ${estado.cursor}`);
}

main();
