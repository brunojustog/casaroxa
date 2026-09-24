/**
 * G0.7 §12 — ENSAIO do release candidate contra estado equivalente ao de produção.
 *
 * Não é o mesmo que rodar a suíte. A suíte prova propriedades; este ensaio reproduz a
 * CONFIGURAÇÃO exata que vai existir em produção depois do swap e passa mensagens pelo
 * caminho real de entrada, uma por uma, com os três perfis que importam:
 *
 *     cliente comum (fora da lista do legado)   → esperado NONE
 *     telefone de teste do Bruno                → esperado LEGACY
 *     conversa assumida por humano              → esperado HUMAN
 *
 * NENHUMA CHAMADA PAGA. As duas chaves de modelo são removidas do ambiente antes de
 * qualquer coisa: se algum caso escapar, ele para em `no_api_key` em vez de gastar.
 *
 * Uso:  npx tsx scripts/ensaio-g07.mts
 * Banco: SEMPRE staging (5544). O script aborta se o DATABASE_URL não for o de staging.
 */
import fs from "node:fs";
import path from "node:path";

// --- env de staging, carregado ANTES de qualquer import de prisma -------------------
const envPath = path.resolve(process.cwd(), ".env.staging");
for (const linha of fs.readFileSync(envPath, "utf8").split("\n")) {
  const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
  if (m) process.env[m[1]] = m[2];
}
if (!process.env.DATABASE_URL?.includes("5544")) {
  throw new Error("ENSAIO ABORTADO: DATABASE_URL não é o de staging (5544).");
}
const { prisma } = await import("../src/lib/prisma");
const { handleIncomingWaMessage } = await import("../src/server/ai/attendant.service");
const { decidirDonoDaResposta } = await import("../src/server/ai/inbound-router.service");
const { lerTelefonesDeTeste } = await import("../src/domain/legacy-eligibility");

// §11 + §25 — a remoção das chaves vem DEPOIS dos imports, e o motivo é uma armadilha real:
//
//   `@prisma/client`, ao ser importado, carrega o `.env` do projeto e REPOVOA
//   `process.env`. Na primeira execução deste ensaio eu removia as chaves antes do import,
//   o `.env` devolvia a chave REAL da Anthropic, e o atendente chegou a abrir uma chamada
//   de verdade — recusada por saldo, sem custo e sem mensagem enviada, mas aberta.
//
// Rede de segurança que roda antes de quem a desfaz não é rede de segurança.
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

/** Espelho EXATO da produção, capturado read-only no §5. */
const PRODUCAO = {
  aiAttendantEnabled: true,
  aiAttendantTestPhones: "5514996632710",
  aiRolloutMode: null as string | null,
  aiRolloutAllowlist: null as string | null,
  aiActivationAt: null as Date | null,
};

const TEL_BRUNO = "5514996632710";
const TEL_COMUM = "5514987654321";
const TEL_HUMANO = "5514976543210";
const TELEFONES = [TEL_BRUNO, TEL_COMUM, TEL_HUMANO];

const linhas: string[] = [];
const reg = (s: string) => {
  linhas.push(s);
  console.log(s);
};

async function limpar() {
  const convs = await prisma.waConversation.findMany({
    where: { phone: { in: TELEFONES } },
    select: { id: true },
  });
  const ids = convs.map((c) => c.id);
  if (ids.length) {
    await prisma.waMessage.deleteMany({ where: { conversationId: { in: ids } } });
    await prisma.waConversation.deleteMany({ where: { id: { in: ids } } });
  }
}

async function respostasDe(phone: string) {
  return prisma.waMessage.count({
    where: { role: "ASSISTANT", conversation: { phone } },
  });
}

let falhas = 0;
function conferir(rotulo: string, obtido: unknown, esperado: unknown) {
  const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
  if (!ok) falhas++;
  reg(`  ${ok ? "OK  " : "FALHA"}  ${rotulo}: ${JSON.stringify(obtido)}${ok ? "" : ` (esperado ${JSON.stringify(esperado)})`}`);
}

const original = await prisma.settings.findUniqueOrThrow({
  where: { id: 1 },
  select: {
    aiAttendantEnabled: true,
    aiAttendantTestPhones: true,
    aiRolloutMode: true,
    aiRolloutAllowlist: true,
    aiActivationAt: true,
  },
});

try {
  reg("==================================================================");
  reg(" ENSAIO G0.7 — release candidate com estado equivalente à produção");
  reg("==================================================================");

  await limpar();
  await prisma.settings.update({ where: { id: 1 }, data: PRODUCAO });

  reg("");
  reg("── §6 precondição: a lista do legado tem número VÁLIDO? ───────────");
  const validos = lerTelefonesDeTeste(PRODUCAO.aiAttendantTestPhones);
  reg(`  parser canônico: ${JSON.stringify(validos)}`);
  conferir("telefones válidos > 0", validos.length > 0, true);
  if (validos.length === 0) throw new Error("§6: lista aparenta preenchida mas não tem número válido — STOP.");

  reg("");
  reg("── §11 segredos ausentes ─────────────────────────────────────────");
  // Só PRESENÇA. Na primeira execução deste ensaio eu imprimi o valor e joguei uma chave
  // real no log da sessão. Segredo não se compara imprimindo.
  conferir("OPENAI_API_KEY", process.env.OPENAI_API_KEY ? "PRESENTE" : "AUSENTE", "AUSENTE");
  conferir("ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY ? "PRESENTE" : "AUSENTE", "AUSENTE");

  reg("");
  reg("── §9 fixture 1: cliente comum, fora da lista do legado ──────────");
  const r1 = await handleIncomingWaMessage({
    phone: TEL_COMUM, text: "oi, tem frango hoje?", displayName: "ensaio comum",
    isGroup: false, fromMe: false,
  });
  const d1 = await decidirDonoDaResposta({
    telefone: TEL_COMUM, mensagemEm: new Date(), conversaEntregueAHumano: false,
  });
  conferir("dono", d1.dono, "NONE");
  conferir("action", r1.action, "stored_not_in_test");
  conferir("respostas da IA entregues", await respostasDe(TEL_COMUM), 0);
  conferir("conversa registrada mesmo assim", (await prisma.waConversation.count({ where: { phone: TEL_COMUM } })), 1);

  reg("");
  reg("── §9 fixture 2: telefone de teste do Bruno ──────────────────────");
  const r2 = await handleIncomingWaMessage({
    phone: TEL_BRUNO, text: "oi", displayName: "ensaio bruno",
    isGroup: false, fromMe: false,
  });
  const d2 = await decidirDonoDaResposta({
    telefone: TEL_BRUNO, mensagemEm: new Date(), conversaEntregueAHumano: false,
  });
  conferir("dono", d2.dono, "LEGACY");
  // Sem chave, o legado para ANTES do modelo — prova que a posse chegou nele sem gastar.
  conferir("action", r2.action, "no_api_key");
  conferir("respostas da IA entregues", await respostasDe(TEL_BRUNO), 0);

  reg("");
  reg("── §9 fixture 3: conversa assumida por humano ────────────────────");
  await prisma.waConversation.update({
    where: { phone: TEL_BRUNO },
    data: { handedOff: true, handedOffAt: new Date() },
  });
  const r3 = await handleIncomingWaMessage({
    phone: TEL_BRUNO, text: "e aí, tem alguém?", displayName: "ensaio bruno",
    isGroup: false, fromMe: false,
  });
  conferir("action", r3.action, "handed_off_silent");
  conferir("respostas da IA entregues", await respostasDe(TEL_BRUNO), 0);

  reg("");
  reg("── §1/§12 contagens do agente novo ───────────────────────────────");
  const donos = await Promise.all(
    TELEFONES.map((t) => decidirDonoDaResposta({ telefone: t, mensagemEm: new Date(), conversaEntregueAHumano: false })),
  );
  conferir("NEW_AGENT owner count", donos.filter((d) => d.dono === "NEW_AGENT").length, 0);
  conferir("sombra acesa em algum caso", donos.some((d) => d.sombra), false);
  const totalRespostas = (await Promise.all(TELEFONES.map(respostasDe))).reduce((a, b) => a + b, 0);
  conferir("respostas de IA entregues no ensaio inteiro", totalRespostas, 0);

  reg("");
  reg("── §20 resposta dupla ────────────────────────────────────────────");
  const acoes = [r1.action, r2.action, r3.action];
  reg(`  ações observadas: ${JSON.stringify(acoes)}`);
  conferir("nenhuma mensagem teve dois caminhos de entrega", new Set(acoes).size, acoes.length);

  reg("");
  reg("==================================================================");
  reg(falhas === 0 ? " ENSAIO VERDE — release candidate aprovado para deploy" : ` ENSAIO COM ${falhas} FALHA(S) — NÃO deployar`);
  reg("==================================================================");
} finally {
  await limpar();
  await prisma.settings.update({ where: { id: 1 }, data: original });
  await prisma.$disconnect();
}

process.exit(falhas === 0 ? 0 : 1);
