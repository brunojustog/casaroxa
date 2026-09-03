import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { CASA_CHURRASCO_MAP, activate, classifyRows } from "../../scripts/data/reclassify-casa-churrasco.mjs";
import { revert } from "../../scripts/data/revert-casa-churrasco.mjs";

/**
 * RC E-B · DATA ACTIVATION produtivo-equivalente (doc 111 §4–§7, GO §9–§12, §33–§34, §45):
 *  - 13 rows esperadas → apply → 13 desejadas; segundo apply → 0 mudanças / 13 já desejadas (idempotência real);
 *  - precondições fortes: ID/nome/categoria/subcategory; qualquer divergência → STOP, partial changes = 0;
 *  - atomicidade: conflito detectado dentro da transação → rollback total (0 rows CC);
 *  - admin change entre preview e apply → não sobrescreve;
 *  - recon: só category/subcategory mudam (snapshot de todas as outras colunas); SaleItem históricos intactos; slug/id iguais;
 *  - mapa inverso: activate → revert restaura EXATAMENTE category/subcategory originais; replay do revert = 0.
 */
const SCRIPT = path.resolve(__dirname, "../../scripts/data/reclassify-casa-churrasco.mjs");
const ids = () => CASA_CHURRASCO_MAP.map((m) => m.id);
const FIX = "RCEB-";
let saleId = "";

async function seedOriginal() {
  for (const m of CASA_CHURRASCO_MAP) {
    const charcoal = m.subcategory === "Carvão";
    await prisma.product.upsert({
      where: { id: m.id },
      update: { name: m.name, category: "EMPORIO", subcategory: null, active: true, showInMenu: !charcoal, imageUrl: charcoal ? null : "/logo.png", salePrice: 99.9, slug: `slug-${m.id}` },
      create: { id: m.id, name: m.name, category: "EMPORIO", salePrice: 99.9, totalCost: 10, active: true, showInMenu: !charcoal, requiresKitchen: false, imageUrl: charcoal ? null : "/logo.png", slug: `slug-${m.id}` },
    });
  }
}
const snapshot = () => prisma.product.findMany({ where: { id: { in: ids() } }, orderBy: { id: "asc" } });
const stripTaxonomy = (rows: Awaited<ReturnType<typeof snapshot>>) => rows.map(({ category: _c, subcategory: _s, updatedAt: _u, ...rest }) => rest);

function runCli(env: Record<string, string>): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, encoding: "utf-8" });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string };
    return { code: err.status ?? 1, out: String(err.stdout ?? "") };
  }
}

beforeAll(async () => {
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: `${FIX}cliente` } } });
  await prisma.sale.deleteMany({ where: { customerName: `${FIX}cliente` } });
  await seedOriginal();
  // 1 SaleItem histórico referenciando uma panela (como os 4 de prod) — não pode ser tocado.
  const sale = await prisma.sale.create({ data: { customerName: `${FIX}cliente`, totalRevenue: 99.9, items: { create: [{ productId: CASA_CHURRASCO_MAP[0].id, quantity: 1, unitPrice: 99.9, unitCost: 10, totalPrice: 99.9, totalCost: 10 } as never] } } as never, select: { id: true } });
  saleId = sale.id;
});
beforeEach(seedOriginal);
afterAll(async () => {
  await prisma.saleItem.deleteMany({ where: { saleId } });
  await prisma.sale.deleteMany({ where: { id: saleId } });
  await prisma.$disconnect();
});

describe("data activation · idempotência real e atomicidade", () => {
  it("preview (CLI) lista as 13 rows e não altera nada; verify falha antes do apply (exit 3)", async () => {
    const pv = runCli({ APPLY: "0" });
    expect(pv.code).toBe(0);
    expect(pv.out).toContain("ativar=13 já_desejado=0 conflitos=0 ausentes=0 (PREVIEW)");
    for (const m of CASA_CHURRASCO_MAP) expect(pv.out).toContain(`${m.id} | ${m.name} | EMPORIO | CASA_CHURRASCO | ${m.subcategory}`);
    expect(await prisma.product.count({ where: { id: { in: ids() }, category: "CASA_CHURRASCO" } })).toBe(0);
    expect(runCli({ VERIFY: "1" }).code).toBe(3);
  });

  it("apply #1 = 13 mudanças; apply #2 = 0 mudanças e 13 já desejadas; verify exit 0; só category/subcategory mudam", async () => {
    const before = stripTaxonomy(await snapshot());
    const r1 = await activate(prisma, { apply: true, log: () => {} });
    expect(r1).toMatchObject({ changed: 13, alreadyDesired: 0, conflicts: 0, stopped: false });
    const r2 = await activate(prisma, { apply: true, log: () => {} });
    expect(r2).toMatchObject({ changed: 0, alreadyDesired: 13, conflicts: 0, stopped: false });
    expect(runCli({ VERIFY: "1" }).code).toBe(0);
    const after = await snapshot();
    expect(stripTaxonomy(after)).toEqual(before); // id, slug, preço, active, showInMenu, requiresKitchen, imagem… intactos
    const subs = Object.fromEntries((await prisma.product.groupBy({ by: ["subcategory"], where: { id: { in: ids() } }, _count: true })).map((g) => [g.subcategory, g._count]));
    expect(subs).toEqual({ "Panelas de Ferro": 10, "Carvão": 3 });
    const hist = await prisma.saleItem.findFirst({ where: { saleId } });
    expect(hist?.productId).toBe(CASA_CHURRASCO_MAP[0].id); // histórico intacto
  });

  it("conflito ANTES do apply (admin renomeou 1 produto após o preview) → STOP, partial changes = 0, exit 2", async () => {
    const one = CASA_CHURRASCO_MAP[3];
    await prisma.product.update({ where: { id: one.id }, data: { name: one.name + " (edição admin)" } });
    const r = await activate(prisma, { apply: true, log: () => {} });
    expect(r.stopped).toBe(true);
    expect(r.conflicts).toBe(1);
    expect(await prisma.product.count({ where: { id: { in: ids() }, category: "CASA_CHURRASCO" } })).toBe(0);
    const cli = runCli({ APPLY: "1" });
    expect(cli.code).toBe(2);
    expect(cli.out).toContain("CONFLITO");
  });

  it("admin alterou subcategoria/categoria (não NULL/EMPORIO) → precondição falha → 0 mudanças", async () => {
    const one = CASA_CHURRASCO_MAP[11];
    await prisma.product.update({ where: { id: one.id }, data: { subcategory: "Lenha" } });
    const r = await activate(prisma, { apply: true, log: () => {} });
    expect(r).toMatchObject({ stopped: true, changed: 0, conflicts: 1 });
    expect(await prisma.product.count({ where: { id: { in: ids() }, category: "CASA_CHURRASCO" } })).toBe(0);
    expect((await prisma.product.findUnique({ where: { id: one.id } }))?.subcategory).toBe("Lenha"); // não atropelado
  });

  it("atomicidade: precondição quebrada DURANTE a transação (row muda entre a classificação e o UPDATE) → rollback total, 0 rows CC", async () => {
    const one = CASA_CHURRASCO_MAP[7];
    // Simula concorrência: o client passado ao script é um proxy que, no primeiro UPDATE da transação, altera outra row do mapa por fora.
    let tampered = false;
    const proxy = new Proxy(prisma, {
      get(target, prop) {
        if (prop !== "$transaction") return Reflect.get(target, prop);
        return async (fn: (tx: typeof prisma) => Promise<number>) =>
          target.$transaction(async (tx) => {
            const txProxy = new Proxy(tx, {
              get(t, p) {
                if (p !== "product") return Reflect.get(t, p);
                return new Proxy(t.product, {
                  get(pt, pp) {
                    if (pp !== "updateMany") return Reflect.get(pt, pp);
                    return async (args: unknown) => {
                      if (!tampered) {
                        tampered = true;
                        await prisma.product.update({ where: { id: one.id }, data: { name: one.name + " X" } }); // fora da tx
                      }
                      return (pt as typeof prisma.product).updateMany(args as never);
                    };
                  },
                });
              },
            });
            return fn(txProxy as typeof prisma);
          });
      },
    });
    await expect(activate(proxy as typeof prisma, { apply: true, log: () => {} })).rejects.toThrow(/rollback total/);
    expect(await prisma.product.count({ where: { id: { in: ids() }, category: "CASA_CHURRASCO" } })).toBe(0);
    expect(await prisma.product.count({ where: { id: { in: ids() }, subcategory: { not: null } } })).toBe(0);
  });

  it("classifyRows: 'desired' quando já ativado; 'original' quando EMPORIO/NULL; 'conflict' caso contrário; 'missing' sem row", () => {
    const m = CASA_CHURRASCO_MAP[0];
    const cls = (row: Record<string, unknown> | null) => classifyRows([m], row ? [row] : [])[0].status;
    expect(cls({ id: m.id, name: m.name, category: "EMPORIO", subcategory: null })).toBe("original");
    expect(cls({ id: m.id, name: m.name, category: "CASA_CHURRASCO", subcategory: m.subcategory })).toBe("desired");
    expect(cls({ id: m.id, name: m.name, category: "CASA_CHURRASCO", subcategory: "Outra" })).toBe("conflict");
    expect(cls({ id: m.id, name: m.name, category: "CONGELADOS", subcategory: null })).toBe("conflict");
    expect(cls({ id: m.id, name: "outro", category: "EMPORIO", subcategory: null })).toBe("conflict");
    expect(cls(null)).toBe("missing");
  });
});

describe("mapa inverso (desired → original) — recovery não emergencial", () => {
  it("activate → revert restaura EXATAMENTE category/subcategory originais; ids/slug/histórico intactos; replay do revert = 0", async () => {
    const original = await snapshot();
    expect(await activate(prisma, { apply: true, log: () => {} })).toMatchObject({ changed: 13 });
    const rv = await revert(prisma, { apply: true, log: () => {} });
    expect(rv).toMatchObject({ changed: 13, stopped: false });
    const restored = await snapshot();
    expect(restored.map((r) => [r.id, r.category, r.subcategory, r.slug])).toEqual(original.map((r) => [r.id, r.category, r.subcategory, r.slug]));
    expect(stripTaxonomy(restored)).toEqual(stripTaxonomy(original));
    expect((await revert(prisma, { apply: true, log: () => {} })).changed).toBe(0);
    expect((await prisma.saleItem.findFirst({ where: { saleId } }))?.productId).toBe(CASA_CHURRASCO_MAP[0].id);
  });

  it("revert com row em estado inesperado → STOP sem alterar nada", async () => {
    await activate(prisma, { apply: true, log: () => {} });
    const one = CASA_CHURRASCO_MAP[5];
    await prisma.product.update({ where: { id: one.id }, data: { subcategory: "Facas" } }); // admin mexeu depois da ativação
    const rv = await revert(prisma, { apply: true, log: () => {} });
    expect(rv).toMatchObject({ changed: 0, stopped: true });
    expect(await prisma.product.count({ where: { id: { in: ids() }, category: "CASA_CHURRASCO" } })).toBe(13);
  });
});
