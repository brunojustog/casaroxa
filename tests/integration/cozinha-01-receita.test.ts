import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * Tela da cozinha — o que ela salva tem de passar pelo caminho de verdade.
 *
 * O risco desta feature não é a UI: é alguém gravar RecipeItem por fora e o custo do
 * produto nunca recalcular. Estes testes provam que a action da cozinha usa o MESMO
 * `saveRecipe` do /fichas-tecnicas — com snapshot de custo, cascata e `reviewed` zerado.
 */

/**
 * `requireAuth` relê o usuário no BANCO pelo id da sessão — de propósito, para que
 * desativar alguém tenha efeito na action seguinte. Então a fixture cria usuários de
 * verdade e a sessão aponta para eles: o gate exercitado é o real, não um atalho.
 */
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const sessao = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/server/auth", () => ({
  auth: vi.fn(async () => (sessao.userId ? { user: { id: sessao.userId } } : null)),
}));

import { prisma } from "@/lib/prisma";
import { salvarReceitaDaCozinhaAction, marcarExigeReceitaAction } from "@/server/actions/cozinha";
import {
  listarProdutosSemReceita,
  getProdutoParaReceita,
} from "@/server/services/cozinha.service";

const PFX = "coz01-";
let produtoId = "";
let revendaId = "";
let ingA = "";
let ingB = "";
let idOperador = "";
let idAdmin = "";

beforeAll(async () => {
  await limpar();

  idOperador = (
    await prisma.user.upsert({
      where: { email: `${PFX}op@t.local` },
      update: { role: "OPERADOR", active: true },
      create: { email: `${PFX}op@t.local`, name: `${PFX}op`, passwordHash: "x", role: "OPERADOR" },
      select: { id: true },
    })
  ).id;
  idAdmin = (
    await prisma.user.upsert({
      where: { email: `${PFX}adm@t.local` },
      update: { role: "ADMIN", active: true },
      create: { email: `${PFX}adm@t.local`, name: `${PFX}adm`, passwordHash: "x", role: "ADMIN" },
      select: { id: true },
    })
  ).id;
  sessao.userId = idOperador;

  const a = await prisma.ingredient.create({
    data: { name: `${PFX}arroz`, category: "OUTRO" as never, unit: "KG" as never, unitCost: "6.0000" },
    select: { id: true },
  });
  const b = await prisma.ingredient.create({
    data: { name: `${PFX}oleo`, category: "OUTRO" as never, unit: "LITRO" as never, unitCost: "10.0000" },
    select: { id: true },
  });
  ingA = a.id;
  ingB = b.id;

  produtoId = (
    await prisma.product.create({
      data: { name: `${PFX}prato`, category: "EXTRAS" as never, salePrice: "30.00", totalCost: "0" },
      select: { id: true },
    })
  ).id;

  revendaId = (
    await prisma.product.create({
      data: {
        name: `${PFX}taxa de entrega`,
        category: "EXTRAS" as never,
        salePrice: "8.00",
        totalCost: "0",
        requiresRecipe: false,
      },
      select: { id: true },
    })
  ).id;
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

async function limpar() {
  await prisma.recipeItem.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
}

describe("a lista da cozinha", () => {
  it("mostra o produto que exige receita e ainda não tem", async () => {
    const lista = await listarProdutosSemReceita();
    expect(lista.some((p) => p.id === produtoId)).toBe(true);
  });

  it("NÃO mostra revenda — é o que impede a lista de nunca zerar", async () => {
    const lista = await listarProdutosSemReceita();
    expect(lista.some((p) => p.id === revendaId)).toBe(false);
  });

  it("marcar como revenda tira da lista na hora", async () => {
    sessao.userId = idAdmin;
    const r = await marcarExigeReceitaAction({ productId: produtoId, requiresRecipe: false });
    expect(r.ok).toBe(true);
    expect((await listarProdutosSemReceita()).some((p) => p.id === produtoId)).toBe(false);

    await marcarExigeReceitaAction({ productId: produtoId, requiresRecipe: true });
    expect((await listarProdutosSemReceita()).some((p) => p.id === produtoId)).toBe(true);
    sessao.userId = idOperador;
  });

  it("marcar revenda é do ADMIN — operador não pode", async () => {
    sessao.userId = idOperador;
    const r = await marcarExigeReceitaAction({ productId: produtoId, requiresRecipe: false });
    expect(r.ok).toBe(false);
  });
});

describe("salvar a receita pela cozinha", () => {
  it("o OPERADOR consegue salvar — é o ponto da tela", async () => {
    sessao.userId = idOperador;
    const r = await salvarReceitaDaCozinhaAction({
      productId: produtoId,
      items: [
        { ingredientId: ingA, quantity: "0,5" },
        { ingredientId: ingB, quantity: "0,1" },
      ],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("passa pelo serviço real: grava snapshot de custo e recalcula o produto", async () => {
    // arroz 6,00/kg × 0,5 = 3,00 · óleo 10,00/L × 0,1 = 1,00 → total 4,00
    const p = await prisma.product.findUniqueOrThrow({
      where: { id: produtoId },
      select: { totalCost: true, recipe: { select: { reviewed: true, items: { select: { unitCostSnapshot: true, totalCost: true } } } } },
    });
    expect(Number(p.totalCost)).toBeCloseTo(4, 2);
    expect(p.recipe!.items).toHaveLength(2);
    // o snapshot existe — não é lido "ao vivo" do ingrediente
    expect(p.recipe!.items.every((i) => Number(i.unitCostSnapshot) > 0)).toBe(true);
  });

  it("nasce aguardando conferência: reviewed = false, de propósito", async () => {
    const r = await prisma.recipe.findFirstOrThrow({
      where: { productId: produtoId },
      select: { reviewed: true },
    });
    expect(r.reviewed).toBe(false);
  });

  it("depois de salvar, o produto sai da lista da cozinha", async () => {
    expect((await listarProdutosSemReceita()).some((p) => p.id === produtoId)).toBe(false);
  });

  it("reabrir o produto traz o que ela já tinha digitado, com a unidade do ingrediente", async () => {
    const p = await getProdutoParaReceita(produtoId);
    expect(p!.itens).toHaveLength(2);
    const arroz = p!.itens.find((i) => i.ingredientId === ingA)!;
    expect(arroz.unidade).toBe("KG");
    expect(Number(arroz.quantidade)).toBeCloseTo(0.5, 4);
  });
});

describe("a saída para ela não travar", () => {
  it("'não achei' vira pendência na observação, e a receita salva mesmo assim", async () => {
    sessao.userId = idOperador;
    const r = await salvarReceitaDaCozinhaAction({
      productId: produtoId,
      items: [{ ingredientId: ingA, quantity: "1" }],
      naoAchei: "meio maço de cheiro-verde",
    });
    expect(r.ok).toBe(true);

    const rec = await prisma.recipe.findFirstOrThrow({
      where: { productId: produtoId },
      select: { notes: true },
    });
    expect(rec.notes).toContain("PENDÊNCIA DA COZINHA:");
    expect(rec.notes).toContain("cheiro-verde");
  });

  it("só a pendência, sem nenhum ingrediente, ainda salva — ela não fica presa", async () => {
    const outro = await prisma.product.create({
      data: { name: `${PFX}prato2`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "0" },
      select: { id: true },
    });
    const r = await salvarReceitaDaCozinhaAction({
      productId: outro.id,
      items: [],
      naoAchei: "não sei o nome, é o tempero vermelho",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("sem ingrediente e sem pendência, avisa em vez de salvar vazio", async () => {
    const outro = await prisma.product.create({
      data: { name: `${PFX}prato3`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "0" },
      select: { id: true },
    });
    const r = await salvarReceitaDaCozinhaAction({ productId: outro.id, items: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/ingrediente/i);
  });
});

describe("o gate de permissão", () => {
  it("sem sessão, não salva", async () => {
    sessao.userId = null;
    const r = await salvarReceitaDaCozinhaAction({
      productId: produtoId,
      items: [{ ingredientId: ingA, quantity: "1" }],
    });
    expect(r.ok).toBe(false);
    sessao.userId = idOperador;
  });
});
