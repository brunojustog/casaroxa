import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

import { prisma } from "@/lib/prisma";
import { limparCatalogoEVendas } from "../helpers/limpeza";
import { setSaleProgress } from "@/server/services/sales.service";
import { saleProgressUpdateSchema } from "@/schemas/sale.schema";
import { seedUsers } from "./fixtures";

/**
 * O HORÁRIO DE ENTREGA NÃO PODE SUMIR SOZINHO.
 *
 * 04/10/2026, em serviço: três pedidos perderam o horário no mesmo minuto. O horário é o
 * eixo do painel da cozinha — sem ele o pedido cai no padrão de 30 min e a fila passa a ser
 * ordenada por uma hora que ninguém combinou com o cliente. Some em silêncio; ninguém
 * percebe até o cliente chegar.
 *
 * Eram DOIS defeitos empilhados, e só o primeiro estava diagnosticado:
 *
 *   1. O schema dobrava "não informado" e "apagar" no mesmo `null`, então qualquer tela que
 *      mandasse só `{ progress }` — o painel da cozinha faz isso — apagava o horário.
 *   2. A guarda de idempotência saía antes de gravar quando a etapa era a mesma, e o botão
 *      "Salvar estimativa" manda justamente a etapa atual: ele NUNCA gravou nada. Os
 *      horários existentes entravam de carona com a mudança de etapa — a mesma carona que o
 *      defeito 1 obrigou a remover.
 *
 * Por isso os dois casos vivem no mesmo arquivo: consertar um sem o outro deixaria o sistema
 * sem NENHUMA forma de definir horário.
 */
let adminId: string;
let productId: string;

async function vendaCom(estimativa: number | null, progress = "CONFIRMADO") {
  const s = await prisma.sale.create({
    data: {
      occurredAt: new Date(),
      source: "SITE",
      status: "ABERTA",
      progress: progress as never,
      openedInPdv: false,
      customerName: "Teste horário",
      progressEstimateMinutes: estimativa,
    },
  });
  await prisma.saleItem.create({
    data: {
      saleId: s.id, productId, quantity: 1,
      unitPrice: "10.00", unitCost: "5.0000", totalPrice: "10.00", totalCost: "5.0000",
    },
  });
  return s.id;
}

const horarioDe = async (id: string) =>
  (await prisma.sale.findUniqueOrThrow({ where: { id }, select: { progressEstimateMinutes: true } }))
    .progressEstimateMinutes;

beforeAll(async () => {
  await limparCatalogoEVendas();
  ({ adminId } = await seedUsers());
  const p = await prisma.product.create({
    data: {
      name: "Produto do teste de horário",
      category: "EXTRAS" as never,
      salePrice: "10.00",
      totalCost: "5.0000",
      active: true,
    },
  });
  productId = p.id;
});

afterAll(async () => {
  await limparCatalogoEVendas();
  await prisma.$disconnect();
});

describe("mudar de etapa preserva o horário", () => {
  it("avançar etapa SEM mencionar a estimativa não apaga", async () => {
    const id = await vendaCom(90);
    await setSaleProgress(id, { progress: "PREPARANDO" } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(90);
  });

  it("várias etapas seguidas continuam preservando", async () => {
    const id = await vendaCom(75);
    for (const p of ["PREPARANDO", "PRONTO", "SAIU_ENTREGA"]) {
      await setSaleProgress(id, { progress: p } as never, { byUserId: adminId });
      expect(await horarioDe(id), p).toBe(75);
    }
  });

  it("venda sem horário continua sem horário (nada é inventado)", async () => {
    const id = await vendaCom(null);
    await setSaleProgress(id, { progress: "PREPARANDO" } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBeNull();
  });
});

describe("salvar a estimativa é um gesto que funciona", () => {
  it("gravar na MESMA etapa grava de verdade (o botão Salvar)", async () => {
    const id = await vendaCom(null, "PRONTO");
    await setSaleProgress(id, { progress: "PRONTO", estimateMinutes: 45 } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(45);
  });

  it("alterar na mesma etapa sobrescreve", async () => {
    const id = await vendaCom(90, "PRONTO");
    await setSaleProgress(id, { progress: "PRONTO", estimateMinutes: 20 } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(20);
  });

  it("limpar explicitamente na mesma etapa apaga — é o operador querendo", async () => {
    const id = await vendaCom(90, "PRONTO");
    await setSaleProgress(id, { progress: "PRONTO", estimateMinutes: null } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBeNull();
  });

  it("sem estimativa na mesma etapa não mexe em nada", async () => {
    const id = await vendaCom(90, "PRONTO");
    await setSaleProgress(id, { progress: "PRONTO" } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(90);
  });

  it("gravar junto com uma mudança de etapa também vale", async () => {
    const id = await vendaCom(null);
    await setSaleProgress(id, { progress: "PREPARANDO", estimateMinutes: 60 } as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(60);
  });
});

/**
 * A COSTURA ONDE O BUG REALMENTE MORAVA.
 *
 * Os testes acima chamam o serviço direto e, por isso, não passam pelo schema — foi lá que
 * o `undefined` virava `null`. O caminho real de toda tela é
 * `action → schema.parse → serviço`, e é esse que precisa ser provado: é exatamente o que o
 * painel da cozinha faz ao mandar só `{ progress }`.
 */
describe("o caminho real das telas: schema + serviço", () => {
  const comoAction = (raw: unknown) => saleProgressUpdateSchema.parse(raw);

  it("o que o painel da cozinha manda NÃO apaga o horário", async () => {
    const id = await vendaCom(90);
    await setSaleProgress(id, comoAction({ progress: "PREPARANDO" }) as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(90);
  });

  it("o que a tela da venda manda ao avançar NÃO apaga", async () => {
    const id = await vendaCom(90);
    await setSaleProgress(id, comoAction({ progress: "PRONTO" }) as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(90);
  });

  it("campo vazio + Salvar continua apagando — é o gesto do operador", async () => {
    const id = await vendaCom(90, "PRONTO");
    await setSaleProgress(id, comoAction({ progress: "PRONTO", estimateMinutes: "" }) as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBeNull();
  });

  it("número + Salvar grava", async () => {
    const id = await vendaCom(null, "PRONTO");
    await setSaleProgress(id, comoAction({ progress: "PRONTO", estimateMinutes: "45" }) as never, { byUserId: adminId });
    expect(await horarioDe(id)).toBe(45);
  });
});
