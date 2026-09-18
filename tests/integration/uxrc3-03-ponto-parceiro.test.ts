import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/customer.service", () => ({
  upsertCustomerFromCheckout: vi.fn(async () => null),
}));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn(async () => {}) }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => {}) }));

/**
 * RC3-A.2 §11 — matriz permanente do PONTO PARCEIRO.
 *
 * A capacidade que este arquivo protege: **encomendar congelados para retirar num ponto
 * parceiro não depende de viagem de compra a Minas** — nunca dependeu. O RC2 mudou a
 * casa comercial dos congelados; o fulfillment do ponto continua o mesmo.
 *
 * Aqui exercitamos o serviço real (`createPublicOrderRequest`), que é a autoridade:
 * o catálogo da vitrine é a regra de exibição, não a de aceitação.
 */

import { prisma } from "@/lib/prisma";
import { createPublicOrderRequest } from "@/server/services/order-request.service";
import { pontoParceiroCatalog } from "@/domain/merchandising";
import { getPublicMenu } from "@/server/services/public-menu.service";

const PFX = "uxrc3c-";
const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000);

let pontoAtivoId = "";
let pontoInativoId = "";
let congeladoId = "";
let congelado2Id = "";
let cozinhaId = "";
let minasId = "";

const pedido = (over: Record<string, unknown> = {}) =>
  ({
    customerName: `${PFX}Cliente`,
    customerPhone: "14999887766",
    requestedFor: daqui(3),
    deliveryMode: "PICKUP",
    items: [{ productId: congeladoId, comboId: null, quantity: 2 }],
    ...over,
  }) as never;

beforeAll(async () => {
  await prisma.orderRequestItem.deleteMany({
    where: { orderRequest: { customerName: { startsWith: PFX } } },
  });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.supplyTrip.deleteMany({ where: { notes: { startsWith: PFX } } });
  await prisma.pickupPoint.deleteMany({ where: { slug: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });

  const ativo = await prisma.pickupPoint.create({
    data: { slug: `${PFX}lencois`, name: `${PFX}Ponto Lençóis`, schedule: "domingo", active: true },
  });
  pontoAtivoId = ativo.id;
  const inativo = await prisma.pickupPoint.create({
    data: { slug: `${PFX}desativado`, name: `${PFX}Ponto Antigo`, active: false },
  });
  pontoInativoId = inativo.id;

  const p = async (nome: string, category: string, over: Record<string, unknown> = {}) =>
    prisma.product.create({
      data: {
        name: `${PFX}${nome}`,
        slug: `${PFX}${nome.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        category: category as never,
        salePrice: "12.00",
        totalCost: "4.0000",
        active: true,
        showInMenu: true,
        requiresKitchen: category === "FRANGO",
        ...over,
      },
    });
  congeladoId = (await p("Coxinha congelada", "CONGELADOS")).id;
  congelado2Id = (await p("Torta congelada", "CONGELADOS")).id;
  cozinhaId = (await p("Frango Assado", "FRANGO")).id;
  minasId = (await p("Queijo Canastra", "EMPORIO", { status: "SOB_ENCOMENDA" })).id;
});

afterAll(async () => {
  await prisma.orderRequestItem.deleteMany({
    where: { orderRequest: { customerName: { startsWith: PFX } } },
  });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.supplyTrip.deleteMany({ where: { notes: { startsWith: PFX } } });
  await prisma.pickupPoint.deleteMany({ where: { slug: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("ponto parceiro — congelados NÃO dependem de viagem a Minas", () => {
  it("SEM nenhuma SupplyTrip aberta, o pedido é criado", async () => {
    expect(await prisma.supplyTrip.count({ where: { status: "AGENDADA" } })).toBe(0);
    const r = await createPublicOrderRequest(
      pedido({ pickupPointId: pontoAtivoId, submissionId: `${PFX}sem-viagem` }),
    );
    const row = await prisma.orderRequest.findUniqueOrThrow({
      where: { id: r.id },
      include: { items: true },
    });
    expect(row.pickupPointId).toBe(pontoAtivoId);
    expect(row.kind).toBe("SEMANAL");
    expect(row.deliveryMode).toBe("PICKUP");
    expect(row.supplyTripId).toBeNull(); // nenhuma viagem envolvida
    expect(row.items).toHaveLength(1);
    expect(Number(row.items[0].quantity)).toBe(2);
  });

  it("COM viagem aberta o resultado é o MESMO — a viagem não governa o ponto", async () => {
    const viagem = await prisma.supplyTrip.create({
      data: {
        tripDate: daqui(10),
        cutoffAt: daqui(5),
        status: "AGENDADA" as never,
        notes: `${PFX}viagem`,
      },
    });
    try {
      const r = await createPublicOrderRequest(
        pedido({
          pickupPointId: pontoAtivoId,
          submissionId: `${PFX}com-viagem`,
          items: [{ productId: congelado2Id, comboId: null, quantity: 1 }],
        }),
      );
      const row = await prisma.orderRequest.findUniqueOrThrow({ where: { id: r.id } });
      expect(row.pickupPointId).toBe(pontoAtivoId);
      expect(row.supplyTripId).toBeNull();
      expect(row.kind).toBe("SEMANAL");
    } finally {
      await prisma.supplyTrip.delete({ where: { id: viagem.id } });
    }
  });
});

describe("ponto parceiro — o servidor é a autoridade", () => {
  it("ponto INATIVO é recusado", async () => {
    await expect(
      createPublicOrderRequest(
        pedido({ pickupPointId: pontoInativoId, submissionId: `${PFX}inativo` }),
      ),
    ).rejects.toThrow(/ponto de retirada indispon/i);
  });

  it("ponto DESCONHECIDO é recusado", async () => {
    await expect(
      createPublicOrderRequest(
        pedido({ pickupPointId: "nao-existe-mesmo", submissionId: `${PFX}desconhecido` }),
      ),
    ).rejects.toThrow(/ponto de retirada indispon/i);
  });

  it("item de COZINHA não passa pelo ponto, mesmo se o client mandar", async () => {
    await expect(
      createPublicOrderRequest(
        pedido({
          pickupPointId: pontoAtivoId,
          submissionId: `${PFX}cozinha`,
          items: [{ productId: cozinhaId, comboId: null, quantity: 1 }],
        }),
      ),
    ).rejects.toThrow(/ponto parceiro/i);
  });

  it("o servidor não confia na categoria enviada pelo client — ele resolve pelo id", async () => {
    // O payload não carrega categoria nenhuma; a recusa acima vem de consulta ao banco.
    const enviado = pedido({
      pickupPointId: pontoAtivoId,
      items: [{ productId: cozinhaId, comboId: null, quantity: 1 }],
    }) as Record<string, unknown>;
    expect(JSON.stringify(enviado)).not.toMatch(/categor|CONGELADOS|FRANGO/i);
  });
});

describe("ponto parceiro — o catálogo da vitrine não foi ampliado (§9)", () => {
  it("só congelados entram, mesmo com Minas e cozinha no menu", async () => {
    const menu = await getPublicMenu();
    const nomes = pontoParceiroCatalog(menu)
      .filter((i) => i.name.startsWith(PFX))
      .map((i) => i.name.slice(PFX.length))
      .sort();
    expect(nomes).toEqual(["Coxinha congelada", "Torta congelada"]);
  });

  it("Minas sob encomenda NÃO vaza para a vitrine do ponto", async () => {
    const menu = await getPublicMenu();
    const ids = pontoParceiroCatalog(menu).map((i) => i.id);
    expect(ids).not.toContain(minasId);
  });

  it("nenhum combo entra na vitrine do ponto", async () => {
    const menu = await getPublicMenu();
    expect(pontoParceiroCatalog(menu).every((i) => i.kind === "PRODUTO")).toBe(true);
  });
});

describe("ponto parceiro — idempotência preservada", () => {
  it("o mesmo submissionId com o MESMO pedido cria UMA encomenda (replay)", async () => {
    const sub = `${PFX}idem-${Date.now()}`;
    // Mesmo payload nas duas chamadas — é o caso do clique repetido / retry de rede.
    const payload = pedido({ pickupPointId: pontoAtivoId, submissionId: sub });
    const a = await createPublicOrderRequest(payload);
    const b = await createPublicOrderRequest(payload);
    expect(b.id).toBe(a.id);
    expect(await prisma.orderRequest.count({ where: { submissionId: sub } })).toBe(1);
  });

  it("mesma chave com pedido DIFERENTE é recusada — não sobrescreve nem duplica", async () => {
    const sub = `${PFX}conflito-${Date.now()}`;
    const primeiro = pedido({ pickupPointId: pontoAtivoId, submissionId: sub });
    await createPublicOrderRequest(primeiro);
    await expect(
      createPublicOrderRequest(
        pedido({
          pickupPointId: pontoAtivoId,
          submissionId: sub,
          items: [{ productId: congelado2Id, comboId: null, quantity: 5 }],
        }),
      ),
    ).rejects.toThrow(/mudan[çc]a no seu pedido/i);
    expect(await prisma.orderRequest.count({ where: { submissionId: sub } })).toBe(1);
  });
});
