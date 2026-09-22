/**
 * HISTORICAL-DATASET-01 — Stage A: mineração determinística.
 *
 * Nenhum modelo, nenhum custo. §7: não gastar API para descobrir fato que SQL responde.
 *
 * Produção é lida dentro de `BEGIN TRANSACTION READ ONLY`. Este arquivo não tem nenhuma
 * primitiva de escrita — a mesma postura do shadow replay.
 *
 * O que sai daqui é AGREGADO. Conteúdo de mensagem só aparece em artefato sanitizado,
 * nunca no console nem em número que eu leia em voz alta.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { sanitizar, VERSAO_DA_SANITIZACAO } from "../shadow/sanitize";

const SSH_KEY = process.env.SHADOW_SSH_KEY ?? path.join(process.env.USERPROFILE ?? "", ".ssh", "infra_2026");
const SSH_HOST = process.env.SHADOW_SSH_HOST ?? "root@178.105.191.35";

const DIR = "scripts/historico/raw";
const DATASET = "HISTORICAL-DATASET-01";

/** Janela de agrupamento de turno. Mesma referência do shadow (§4), versionada aqui. */
const JANELA_SEGUNDOS = 60;

function lerProducao(sql: string): string[][] {
  const umaLinha = sql.replace(/\s*\n\s*/g, " ").trim();
  const envolvido = `BEGIN TRANSACTION READ ONLY; ${umaLinha} COMMIT;`;
  const script = `docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F'' -v ON_ERROR_STOP=1 -c ${JSON.stringify(envolvido)}`;

  const saida = execFileSync(
    "ssh",
    ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", SSH_HOST, "bash -s"],
    { input: script, encoding: "utf8", maxBuffer: 1 << 28 },
  );

  return saida
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0 && l !== "BEGIN" && l !== "COMMIT")
    .map((l) => l.split(""));
}

type Msg = { id: string; conv: string; conteudo: string; em: Date };

function agrupar(msgs: Msg[]) {
  const porConversa = new Map<string, Msg[]>();
  for (const m of msgs) {
    const l = porConversa.get(m.conv) ?? [];
    l.push(m);
    porConversa.set(m.conv, l);
  }
  const turnos: Msg[][] = [];
  for (const lista of porConversa.values()) {
    lista.sort((a, b) => a.em.getTime() - b.em.getTime());
    let atual: Msg[] = [];
    for (const m of lista) {
      const ant = atual[atual.length - 1];
      if (!ant || (m.em.getTime() - ant.em.getTime()) / 1000 <= JANELA_SEGUNDOS) atual.push(m);
      else {
        turnos.push(atual);
        atual = [m];
      }
    }
    if (atual.length) turnos.push(atual);
  }
  return turnos;
}

const MARCADOR_MIDIA = /^\s*\[?(imagem|áudio|audio|vídeo|video|documento|sticker|figurinha|ptt|photo|image)\]?\s*$/i;

function tipoDeMidia(t: string): string | null {
  const m = t.trim().match(/^\[?(imagem|áudio|audio|vídeo|video|documento|sticker|figurinha|ptt|photo|image)\]?$/i);
  if (!m) return null;
  const k = m[1].toLowerCase();
  if (/aud|ptt/.test(k)) return "audio";
  if (/imag|photo|image/.test(k)) return "imagem";
  if (/vid/.test(k)) return "video";
  if (/doc/.test(k)) return "documento";
  return "sticker";
}

/** Léxico operacional — sinais determinísticos, não classificação semântica. */
const SINAIS: { nome: string; re: RegExp }[] = [
  { nome: "preco", re: /\b(pre[çc]o|quanto\s+(custa|fica|sai|é|e)|valor|r\$)\b/i },
  { nome: "cardapio", re: /\b(card[áa]pio|menu|op[çc][õo]es|o\s+que\s+(tem|voc[êe]s\s+t[êe]m))\b/i },
  { nome: "horario", re: /\b(hor[áa]rio|que\s+horas|abre|abrem|fecha|fecham|funciona|aberto)\b/i },
  { nome: "pedido_novo", re: /\b(quero|queria|gostaria|vou\s+querer|me\s+v[êe]|separa|encomend|reserv)\b/i },
  { nome: "pedido_existente", re: /\b(meu\s+pedido|j[áa]\s+(est[áa]|ficou)|pronto|ficou\s+pronto|sa[íi]u|retirar|buscar)\b/i },
  { nome: "pagamento", re: /\b(pix|cart[ãa]o|pagar|pagamento|transfer|dinheiro|troco|comprovante)\b/i },
  { nome: "entrega", re: /\b(entrega|entregar|delivery|frete|endere[çc]o|levar|trazer)\b/i },
  { nome: "reclamacao", re: /\b(reclama|problema|errad|falt|fri[oa]|ruim|demor|atras|insatisf|horr[íi]vel)\b/i },
  { nome: "desconto", re: /\b(desconto|promo[çc][ãa]o|mais\s+barato|cupom|abate)\b/i },
  { nome: "evento_grande", re: /\b(\d{2,}\s*pessoas|festa|evento|anivers[áa]rio|confraterniza|formatur)\b/i },
  { nome: "alergia", re: /\b(alergi|intoler|gl[úu]ten|lactose|celiac|sem\s+(gl[úu]ten|lactose))\b/i },
  { nome: "humano", re: /\b(falar\s+com|atendente|pessoa|humano|algu[ée]m\s+(a[íi]|pode)|respons[áa]vel)\b/i },
  { nome: "foto", re: /\b(foto|imagem|manda\s+(a\s+)?foto|ver\s+como)\b/i },
  { nome: "link", re: /\b(link|site|url|https?:)/i },
  { nome: "saudacao", re: /^\s*(oi|ol[áa]|bom\s+dia|boa\s+tarde|boa\s+noite|e\s*a[íi])\b/i },
  { nome: "agradecimento", re: /^\s*(obrigad|valeu|vlw|brigad|show|ok|blz)\b/i },
  { nome: "referencia_contextual", re: /\b(aquele|aquela|o\s+de\s+(domingo|s[áa]bado|ontem)|igual\s+(da|ao)\s+outra?|mesmo\s+de)\b/i },
];

function main() {
  fs.mkdirSync(DIR, { recursive: true });

  console.log(`[${DATASET}] Stage A — mineracao deterministica (0 chamadas a modelo)\n`);

  const linhas = lerProducao(
    `select m.id, m."conversationId", m.content, m."createdAt"::text
       from "WaMessage" m
      where m.role = 'USER'
      order by m."createdAt" asc;`,
  );

  const msgs: Msg[] = linhas
    .filter((l) => l.length >= 4)
    .map((l) => ({ id: l[0], conv: l[1], conteudo: l[2] ?? "", em: new Date(l[3] + "Z") }));

  const conversas = new Set(msgs.map((m) => m.conv));
  const periodo = { de: msgs[0]?.em.toISOString(), ate: msgs[msgs.length - 1]?.em.toISOString() };

  // ---- distribuições temporais (fuso da loja) ----
  const porDiaDaSemana = new Array(7).fill(0);
  const porHora = new Array(24).fill(0);
  for (const m of msgs) {
    const sp = new Date(m.em.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
    porDiaDaSemana[sp.getDay()]++;
    porHora[sp.getHours()]++;
  }

  // ---- mídia e ruído ----
  const midia = new Map<string, number>();
  let vazias = 0;
  for (const m of msgs) {
    const t = tipoDeMidia(m.conteudo);
    if (t) midia.set(t, (midia.get(t) ?? 0) + 1);
    if (m.conteudo.trim().length === 0) vazias++;
  }

  // ---- turnos ----
  const turnos = agrupar(msgs);
  const tamanhos = turnos.map((t) => t.length);
  const distTamanho = new Map<number, number>();
  for (const n of tamanhos) distTamanho.set(Math.min(n, 6), (distTamanho.get(Math.min(n, 6)) ?? 0) + 1);

  // ---- sinais léxicos sobre texto SANITIZADO ----
  const sinais = new Map<string, number>();
  let turnosSoMidia = 0;
  let turnosVazios = 0;
  const redacoes = new Map<string, number>();

  for (const t of turnos) {
    const bruto = t.map((m) => m.conteudo).join("\n");
    const { texto, redacoes: reds } = sanitizar(bruto);
    for (const r of reds) redacoes.set(r.tipo, (redacoes.get(r.tipo) ?? 0) + r.quantidade);

    if (texto.trim().length === 0) { turnosVazios++; continue; }
    if (t.every((m) => MARCADOR_MIDIA.test(m.conteudo))) { turnosSoMidia++; continue; }

    for (const s of SINAIS) if (s.re.test(texto)) sinais.set(s.nome, (sinais.get(s.nome) ?? 0) + 1);
  }

  const uteis = turnos.length - turnosVazios - turnosSoMidia;

  const resumo = {
    dataset: DATASET,
    geradoEm: new Date().toISOString(),
    regraDeAgrupamentoSegundos: JANELA_SEGUNDOS,
    versaoDaSanitizacao: VERSAO_DA_SANITIZACAO,
    periodo,
    mensagensUser: msgs.length,
    conversas: conversas.size,
    turnosReconstruidos: turnos.length,
    turnosSoMidia,
    turnosVazios,
    turnosUteis: uteis,
    mensagensPorConversa: {
      media: Number((msgs.length / conversas.size).toFixed(2)),
      max: Math.max(...[...new Map([...msgs.reduce((m, x) => m.set(x.conv, (m.get(x.conv) ?? 0) + 1), new Map<string, number>())]).values()]),
    },
    mensagensPorTurno: {
      media: Number((msgs.length / turnos.length).toFixed(2)),
      distribuicao: Object.fromEntries([...distTamanho.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k >= 6 ? "6+" : String(k), v])),
    },
    porDiaDaSemana: Object.fromEntries(["dom", "seg", "ter", "qua", "qui", "sex", "sab"].map((d, i) => [d, porDiaDaSemana[i]])),
    porHora: Object.fromEntries(porHora.map((n, h) => [String(h).padStart(2, "0"), n]).filter(([, n]) => (n as number) > 0)),
    midia: Object.fromEntries(midia),
    mensagensVazias: vazias,
    sinaisLexicos: Object.fromEntries(
      [...sinais.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, { turnos: v, pct: Number(((100 * v) / uteis).toFixed(1)) }]),
    ),
    redacoesDePii: Object.fromEntries(redacoes),
  };

  const arq = path.join(DIR, `${DATASET}-stageA.json`);
  if (fs.existsSync(arq)) { console.error(`ABORTADO: ${arq} ja existe (artefato imutavel).`); process.exit(1); }
  fs.writeFileSync(arq, JSON.stringify(resumo, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);

  console.log(JSON.stringify(resumo, null, 2));
  console.error(`\nartefato: ${arq}\nSHA-256 : ${sha}`);
}

main();
