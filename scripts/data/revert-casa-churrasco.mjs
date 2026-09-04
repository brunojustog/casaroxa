/**
 * E-B (doc 111 §7) — MAPA INVERSO (desired → original) para recovery NÃO emergencial da ativação de dados.
 * Em incidente de aplicação o primeiro passo é rollback APP → E-A (01e3520), que LÊ as rows CASA_CHURRASCO; este script só
 * é usado por requisito comercial/operacional específico. Mesmas garantias do script de ativação: precondições fortes por row
 * (id · nome · category = CASA_CHURRASCO · subcategory = alvo do mapa), transação única (tudo ou nada), replay = 0,
 * toca somente Product.category e Product.subcategory (volta para EMPORIO / NULL, o estado original de produção).
 *
 *   node scripts/data/revert-casa-churrasco.mjs           → PREVIEW
 *   APPLY=1 node scripts/data/revert-casa-churrasco.mjs   → APPLY
 */
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";
import { CASA_CHURRASCO_MAP, SOURCE_CATEGORY, TARGET_CATEGORY } from "./reclassify-casa-churrasco.mjs";

/** Estado original de produção antes da ativação (fonte: preview read-only de prod, doc 110 §3). */
export const ORIGINAL_STATE = { category: SOURCE_CATEGORY, subcategory: null };

export function classifyForRevert(map, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return map.map((m) => {
    const r = byId.get(m.id);
    if (!r) return { status: "missing", reason: "ID ausente", row: null, m };
    if (r.name !== m.name) return { status: "conflict", reason: `nome diverge: db="${r.name}"`, row: r, m };
    if (r.category === ORIGINAL_STATE.category && r.subcategory === ORIGINAL_STATE.subcategory) return { status: "desired", reason: "já no estado original", row: r, m };
    if (r.category === TARGET_CATEGORY && r.subcategory === m.subcategory) return { status: "original", reason: "ativada → reverter", row: r, m };
    return { status: "conflict", reason: `estado inesperado: ${r.category}/${r.subcategory ?? "NULL"}`, row: r, m };
  });
}

/**
 * @param {import("@prisma/client").PrismaClient} prisma
 * @param {{ apply?: boolean, log?: (...args: any[]) => void }} [opts]
 */
export async function revert(prisma, opts = {}) {
  const { apply, log = console.log } = opts;
  const rows = await prisma.product.findMany({ where: { id: { in: CASA_CHURRASCO_MAP.map((m) => m.id) } }, select: { id: true, name: true, category: true, subcategory: true } });
  const cls = classifyForRevert(CASA_CHURRASCO_MAP, rows);
  const toRevert = cls.filter((c) => c.status === "original");
  const already = cls.filter((c) => c.status === "desired");
  const bad = cls.filter((c) => c.status === "conflict" || c.status === "missing");
  for (const c of cls) log(`${{ original: "← reverter", desired: "= original", conflict: "✗ CONFLITO", missing: "✗ AUSENTE " }[c.status]} ${c.m.id} ${c.m.name}${c.status === "conflict" || c.status === "missing" ? " — " + c.reason : ""}`);
  log(`\nresumo: reverter=${toRevert.length} já_original=${already.length} problemas=${bad.length} (${apply ? "APPLY" : "PREVIEW"})`);
  if (bad.length > 0) { log("STOP: precondições violadas — NADA alterado."); return { changed: 0, stopped: true }; }
  if (!apply || toRevert.length === 0) return { changed: 0, stopped: false };
  const changed = await prisma.$transaction(async (tx) => {
    let n = 0;
    for (const c of toRevert) {
      const r = await tx.product.updateMany({
        where: { id: c.m.id, name: c.m.name, category: TARGET_CATEGORY, subcategory: c.m.subcategory },
        data: { category: ORIGINAL_STATE.category, subcategory: ORIGINAL_STATE.subcategory },
      });
      if (r.count !== 1) throw new Error(`precondição falhou para ${c.m.id}: count=${r.count} — rollback total`);
      n += r.count;
    }
    return n;
  });
  log(`aplicado: ${changed} produto(s) revertidos (transação única).`);
  return { changed, stopped: false };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const res = await revert(prisma, { apply: process.env.APPLY === "1" });
    if (res.stopped) process.exitCode = 2;
  } catch (e) {
    console.error(String(e && e.message ? e.message : e));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
