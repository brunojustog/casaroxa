/**
 * E-B (doc 110/111) — ATIVAÇÃO DE DADOS da taxonomia Casa & Churrasco. NÃO é migration (data057 é foundation e não muda).
 *
 * Mapa EXPLÍCITO por ID (nunca por nome em runtime): 13 produtos de produção, EMPORIO → CASA_CHURRASCO.
 *
 * Modos:
 *   node scripts/data/reclassify-casa-churrasco.mjs            → PREVIEW (dry-run; nada muda)
 *   APPLY=1 node scripts/data/reclassify-casa-churrasco.mjs    → APPLY (uma transação; tudo ou nada)
 *   VERIFY=1 node scripts/data/reclassify-casa-churrasco.mjs   → VERIFY (exit 0 só se as 13 rows estão no estado desejado)
 *
 * Precondições FORTES por row (doc 111 §4): id existe · nome idêntico · category = EMPORIO · subcategory = NULL.
 * Row já no estado desejado (CASA_CHURRASCO + subcategoria alvo) = "already desired" (idempotência real: replay = 0).
 * QUALQUER outro estado (editada pelo admin depois do preview, categoria diferente, subcategoria preenchida) = CONFLICT →
 * a ativação inteira PARA (exit 2) e NADA é alterado. Atomicidade: os UPDATEs rodam numa única transação com o guard
 * completo no WHERE; se algum não afetar exatamente 1 row, rollback total (nunca "8 CC / 5 EMPORIO").
 * Toca somente Product.category e Product.subcategory (id/slug/preço/estoque/active/histórico intactos).
 */
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";

export const TARGET_CATEGORY = "CASA_CHURRASCO";
export const SOURCE_CATEGORY = "EMPORIO";

/** id · nome exato em produção · subcategoria alvo. 10 panelas/utensílios de ferro + 3 carvões. */
export const CASA_CHURRASCO_MAP = [
  { id: "cmtedr2nx0009z0ijnhkrrwjt", name: "Assadeira Beira Alta de Ferro 28x16 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2oe000hz0ijbimo6qh1", name: "Assadeira Beira Alta de Ferro 36x20 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2q3001dz0ijam676qi3", name: "Caçarola de Ferro com Tampa 18x15 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2qg001lz0ijwqw3ijqs", name: "Caçarola de Ferro com Tampa 20x16 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2qs001tz0ijbrhl0o5v", name: "Caçarola de Ferro com Tampa 22x17 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2nb0001z0ijojc8lqn5", name: "Chapa Oval de Ferro com Cabo 25x18 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2po0015z0ijulurj5ij", name: "Frigideira de Ferro Preta com Cabo 28 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2r60021z0ijdwvbjsci", name: "Panela para Parmegiana de Ferro 22 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2ot000pz0ij6c98n69o", name: "Travessa Redonda de Ferro com Alça 18 cm", subcategory: "Panelas de Ferro" },
  { id: "cmtedr2pa000xz0ijvlne0r7t", name: "Travessa Redonda de Ferro com Alça 22 cm", subcategory: "Panelas de Ferro" },
  // carvão → "Carvão" (decisão E.1/E-B: intenção comercial ligada ao churrasco)
  { id: "cmsa2ptoj0004berodxhrk626", name: "Carvão Pacote 2,5kg", subcategory: "Carvão" },
  { id: "cmsa2ptp6000cbero9vpfc028", name: "Carvão Pacote 4kg", subcategory: "Carvão" },
  { id: "cmsa2ptpj000kberocndtcqxx", name: "Carvão Pacote 8kg", subcategory: "Carvão" },
];

/**
 * Classifica cada row do mapa contra o estado real do banco.
 * @returns {{ status: "original"|"desired"|"conflict"|"missing", reason: string, row: any, m: any }[]}
 */
export function classifyRows(map, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return map.map((m) => {
    const r = byId.get(m.id);
    if (!r) return { status: "missing", reason: "ID ausente", row: null, m };
    if (r.name !== m.name) return { status: "conflict", reason: `nome diverge: db="${r.name}"`, row: r, m };
    if (r.category === TARGET_CATEGORY && r.subcategory === m.subcategory) return { status: "desired", reason: "já no estado desejado", row: r, m };
    if (r.category === SOURCE_CATEGORY && r.subcategory === null) return { status: "original", reason: "EMPORIO/NULL → ativar", row: r, m };
    return { status: "conflict", reason: `estado inesperado: ${r.category}/${r.subcategory ?? "NULL"} (editado após o preview?)`, row: r, m };
  });
}

/**
 * Aplica a ativação. Retorna { changed, alreadyDesired, conflicts, missing }. Lança (rollback) se qualquer UPDATE não afetar
 * exatamente 1 row. `prisma` pode ser um client normal; a transação é interna.
 */
/**
 * @param {import("@prisma/client").PrismaClient} prisma
 * @param {{ apply?: boolean, log?: (...args: any[]) => void }} [opts]
 */
export async function activate(prisma, opts = {}) {
  const { apply, log = console.log } = opts;
  const rows = await prisma.product.findMany({
    where: { id: { in: CASA_CHURRASCO_MAP.map((m) => m.id) } },
    select: { id: true, name: true, category: true, subcategory: true },
  });
  const classified = classifyRows(CASA_CHURRASCO_MAP, rows);
  const toChange = classified.filter((c) => c.status === "original");
  const desired = classified.filter((c) => c.status === "desired");
  const conflicts = classified.filter((c) => c.status === "conflict");
  const missing = classified.filter((c) => c.status === "missing");
  for (const c of classified) {
    const mark = { original: "→ ativar  ", desired: "= já ok   ", conflict: "✗ CONFLITO", missing: "✗ AUSENTE " }[c.status];
    log(`${mark} ${c.m.id} ${c.m.name}${c.status === "original" || c.status === "desired" ? "" : " — " + c.reason}`);
  }
  log(`\nresumo: ativar=${toChange.length} já_desejado=${desired.length} conflitos=${conflicts.length} ausentes=${missing.length} (${apply ? "APPLY" : "PREVIEW"})`);
  if (conflicts.length + missing.length > 0) {
    log("STOP: precondições violadas — NADA alterado (nenhuma row do mapa é atualizada enquanto houver conflito).");
    return { changed: 0, alreadyDesired: desired.length, conflicts: conflicts.length, missing: missing.length, stopped: true };
  }
  if (toChange.length > 0) {
    log("\nPREVIEW — these rows will change:");
    log("ID | product | from | to | subcategory");
    for (const c of toChange) log(`${c.m.id} | ${c.m.name} | ${SOURCE_CATEGORY} | ${TARGET_CATEGORY} | ${c.m.subcategory}`);
  }
  if (!apply || toChange.length === 0) return { changed: 0, alreadyDesired: desired.length, conflicts: 0, missing: 0, stopped: false };

  // Uma transação: cada UPDATE carrega o guard completo no WHERE; count !== 1 → throw → rollback de tudo.
  const changed = await prisma.$transaction(async (tx) => {
    let n = 0;
    for (const c of toChange) {
      const r = await tx.product.updateMany({
        where: { id: c.m.id, name: c.m.name, category: SOURCE_CATEGORY, subcategory: null },
        data: { category: TARGET_CATEGORY, subcategory: c.m.subcategory },
      });
      if (r.count !== 1) throw new Error(`precondição falhou durante a transação para ${c.m.id} (${c.m.name}): count=${r.count} — rollback total`);
      n += r.count;
    }
    return n;
  });
  log(`aplicado: ${changed} produto(s) ativados (transação única).`);
  return { changed, alreadyDesired: desired.length, conflicts: 0, missing: 0, stopped: false };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    if (process.env.VERIFY === "1") {
      const rows = await prisma.product.findMany({ where: { id: { in: CASA_CHURRASCO_MAP.map((m) => m.id) } }, select: { id: true, name: true, category: true, subcategory: true } });
      const cls = classifyRows(CASA_CHURRASCO_MAP, rows);
      const ok = cls.filter((c) => c.status === "desired").length;
      console.log(`verify: desired=${ok}/${CASA_CHURRASCO_MAP.length}`);
      for (const c of cls) if (c.status !== "desired") console.log(`  ✗ ${c.m.id} ${c.m.name}: ${c.status} — ${c.reason}`);
      process.exitCode = ok === CASA_CHURRASCO_MAP.length ? 0 : 3;
      return;
    }
    const res = await activate(prisma, { apply: process.env.APPLY === "1" });
    if (res.stopped) process.exitCode = 2;
  } catch (e) {
    console.error(String(e && e.message ? e.message : e));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
// Main-guard ESM: só executa quando rodado diretamente (importar o mapa NÃO dispara nada).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
