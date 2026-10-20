import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * RC3-B — a Coxa tradicional com o banco de verdade.
 *
 * Três contratos comerciais são provados aqui, não deduzidos:
 *  1. o SKU de **2 un** é à-la-carte: aparece na vitrine e em `/encomenda/assados`;
 *  2. os de **4 e 6 un** pertencem ao montador: somem da vitrine à-la-carte mas
 *     continuam com URL viva;
 *  3. o **preço é do servidor** — o cliente manda ids, nunca valor.
 */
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

import { prisma } from "@/lib/prisma";
import { getPublicMenu } from "@/server/services/public-menu.service";
import { createPublicOrderRequest } from "@/server/services/order-request.service";
import { cardapioMerchandising, encomendaAssadosCatalog, pontoParceiroCatalog } from "@/domain/merchandising";
import { PRODUTOS_DE_MONTADOR } from "@/domain/montadores";
import { MSC_CARNES, carnesDaFamilia } from "@/domain/monte-seu-combo";

const COXA2 = "Coxa e Sobrecoxa — 2 un.";
const COXA4 = "Coxa e Sobrecoxa — 4 un.";
const COXA6 = "Coxa e Sobrecoxa — 6 un.";

/**
 * Preço de combo lido da TABELA REAL, nunca repetido aqui.
 *
 * Em 04/10/2026 o Bruno revisou o combo de coxa (56,90→72,00 e 69,90→86,90). O commit do
 * preço atualizou três arquivos de teste e deixou este e o de componentes para trás — as
 * duas suítes foram para produção vermelhas e ficaram assim 16 dias. Derivando da tabela,
 * o próximo ajuste de preço não quebra mais o teste.
 */
const comboCents = (nome: string) => MSC_CARNES[nome].comboCents;
const RECHEADA = "Coxa e Sobrecoxa Recheada Assada";

const PRECOS: Record<string, string> = {
  [COXA2]: "13.90",
  [COXA4]: "26.90",
  [COXA6]: "39.90",
  [RECHEADA]: "49.90",
  "Costela 1kg": "79.90",
  "Frango Assado Inteiro": "54.90",
  "Arroz Branco": "12.00",
  "Mandioca Cozida com Bacon e Alho 500g": "15.90",
  "Farofa da Casa 180g": "7.00",
  "Farofa da Casa 280g": "10.00",
  "Maionese 350g": "17.90",
};

const ids = new Map<string, string>();
const daqui = (d: number) => new Date(Date.now() + d * 86_400_000);

const limpar = async () => {
  await prisma.orderRequestItem.deleteMany({
    where: { orderRequest: { customerName: { startsWith: "rc3b-" } } },
  });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: "rc3b-" } } });
  // O seed de staging cria Combos que referenciam estes nomes — soltar o FK antes.
  const alvo = [...Object.keys(PRECOS), "rc3b-Coxinha congelada"];
  const produtos = await prisma.product.findMany({ where: { name: { in: alvo } }, select: { id: true } });
  if (produtos.length > 0) {
    await prisma.comboItem.deleteMany({ where: { productId: { in: produtos.map((p) => p.id) } } });
    await prisma.saleItem.deleteMany({ where: { productId: { in: produtos.map((p) => p.id) } } });
    await prisma.orderRequestItem.deleteMany({ where: { productId: { in: produtos.map((p) => p.id) } } });
  }
  await prisma.product.deleteMany({ where: { name: { in: alvo } } });
};

beforeAll(async () => {
  await limpar();

  const criar = async (name: string, category: string, over: Record<string, unknown> = {}) => {
    const p = await prisma.product.create({
      data: {
        name,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        category: category as never,
        salePrice: PRECOS[name] ?? "10.00",
        totalCost: "4.0000",
        active: true,
        showInMenu: true,
        requiresKitchen: true,
        ...over,
      },
    });
    ids.set(name, p.id);
  };
  // os 3 SKUs de Coxa PÚBLICOS — é o estado futuro que este RC valida
  await criar(COXA2, "FRANGO");
  await criar(COXA4, "FRANGO");
  await criar(COXA6, "FRANGO");
  // a recheada existe no catálogo mas NÃO é publicada
  await criar(RECHEADA, "FRANGO", { showInMenu: false });
  await criar("Costela 1kg", "COSTELA");
  await criar("Frango Assado Inteiro", "FRANGO");
  await criar("Arroz Branco", "ACOMPANHAMENTOS");
  await criar("Mandioca Cozida com Bacon e Alho 500g", "ACOMPANHAMENTOS");
  await criar("Farofa da Casa 180g", "ACOMPANHAMENTOS");
  await criar("Farofa da Casa 280g", "ACOMPANHAMENTOS");
  await criar("Maionese 350g", "ACOMPANHAMENTOS");
  await criar("rc3b-Coxinha congelada", "CONGELADOS", { requiresKitchen: false });
});

afterAll(async () => {
  await limpar().catch(() => {});
  await prisma.$disconnect();
});

const nomes = <T extends { name: string }>(l: T[]) => l.map((i) => i.name);

describe("RC3-B · vitrine — 2 un à-la-carte, 4/6 no montador (§28)", () => {
  it("o Cardápio mostra o 2 un em 'Encomende seu assado'", async () => {
    const m = cardapioMerchandising(await getPublicMenu(), PRODUTOS_DE_MONTADOR);
    expect(nomes(m.assados)).toContain(COXA2);
  });

  it("e NÃO mostra 4 nem 6 un como cards à-la-carte", async () => {
    const m = cardapioMerchandising(await getPublicMenu(), PRODUTOS_DE_MONTADOR);
    expect(nomes(m.assados)).not.toContain(COXA4);
    expect(nomes(m.assados)).not.toContain(COXA6);
    expect(nomes(m.resolvidosPorMontador)).toEqual(expect.arrayContaining([COXA4, COXA6]));
  });

  it("a recheada não aparece em lugar nenhum da vitrine (§16)", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, PRODUTOS_DE_MONTADOR);
    const tudo = [...m.assados, ...m.acompanhamentos, ...m.combosProntos, ...m.resolvidosPorMontador];
    expect(nomes(tudo).some((n) => /rechead/i.test(n))).toBe(false);
    expect(menu.flatMap((c) => c.items).some((i) => /rechead/i.test(i.name))).toBe(false);
  });
});

describe("RC3-B · /encomenda/assados (§29)", () => {
  it("oferece o 2 un e esconde 4 e 6", async () => {
    const c = encomendaAssadosCatalog(await getPublicMenu(), PRODUTOS_DE_MONTADOR);
    expect(nomes(c.itens)).toContain(COXA2);
    expect(nomes(c.itens)).not.toContain(COXA4);
    expect(nomes(c.itens)).not.toContain(COXA6);
  });

  it("não quebra Costela, Frango nem os acompanhamentos", async () => {
    const c = encomendaAssadosCatalog(await getPublicMenu(), PRODUTOS_DE_MONTADOR);
    expect(nomes(c.assados)).toEqual(expect.arrayContaining(["Costela 1kg", "Frango Assado Inteiro"]));
    expect(nomes(c.acompanhamentos)).toEqual(expect.arrayContaining(["Arroz Branco"]));
  });
});

describe("RC3-B · ponto parceiro nunca recebe Coxa (§32)", () => {
  it("o catálogo do ponto continua só com congelados", async () => {
    const itens = pontoParceiroCatalog(await getPublicMenu());
    expect(nomes(itens)).toContain("rc3b-Coxinha congelada");
    for (const n of [COXA2, COXA4, COXA6, RECHEADA]) expect(nomes(itens)).not.toContain(n);
  });
});

describe("RC3-B · preço é do servidor (§5/§24)", () => {
  const pedido = (over: Record<string, unknown>) =>
    ({
      customerName: "rc3b-Cliente",
      customerPhone: "14999887766",
      requestedFor: daqui(3),
      deliveryMode: "PICKUP",
      items: [],
      ...over,
    }) as never;

  const lados = (farofa: string) => ({
    arroz: ids.get("Arroz Branco")!,
    mandioca: ids.get("Mandioca Cozida com Bacon e Alho 500g")!,
    farofa: ids.get(farofa)!,
    maionese: ids.get("Maionese 350g")!,
  });

  const totalDe = async (id: string) => {
    const itens = await prisma.orderRequestItem.findMany({ where: { orderRequestId: id } });
    return Math.round(
      itens.reduce((a, i) => a + Number(i.unitPriceSnapshot) * Number(i.quantity) * 100, 0),
    );
  };

  it("Coxa 4 un com o padrão sai pelo preço de combo da tabela — calculado no servidor", async () => {
    const r = await createPublicOrderRequest(
      pedido({
        submissionId: "rc3b-4un",
        monteSeuCombo: [{ carneId: ids.get(COXA4)!, lados: lados("Farofa da Casa 180g") }],
      }),
    );
    expect(await totalDe(r.id)).toBe(comboCents(COXA4));
  });

  it("Coxa 6 un com o padrão sai pelo preço de combo da tabela", async () => {
    const r = await createPublicOrderRequest(
      pedido({
        submissionId: "rc3b-6un",
        monteSeuCombo: [{ carneId: ids.get(COXA6)!, lados: lados("Farofa da Casa 280g") }],
      }),
    );
    expect(await totalDe(r.id)).toBe(comboCents(COXA6));
  });

  it("o cliente não tem NEM COMO mandar preço: o combo só carrega ids", async () => {
    const combo = { carneId: ids.get(COXA4)!, lados: lados("Farofa da Casa 180g") };
    // estrutura: nenhum campo de valor existe no contrato do combo
    expect(Object.keys(combo).sort()).toEqual(["carneId", "lados"]);
    expect(Object.keys(combo.lados).sort()).toEqual(["arroz", "farofa", "maionese", "mandioca"]);
    expect(Object.values(combo.lados).every((v) => typeof v === "string")).toBe(true);
    const r = await createPublicOrderRequest(
      pedido({ submissionId: "rc3b-sem-preco", monteSeuCombo: [combo] }),
    );
    expect(await totalDe(r.id)).toBe(comboCents(COXA4));
  });

  it("campo de preço injetado no payload é simplesmente ignorado pelo servidor", async () => {
    const r = await createPublicOrderRequest(
      pedido({
        submissionId: "rc3b-preco-forjado",
        // um cliente malicioso tentando ditar o valor — o schema nem carrega isso,
        // e o servidor recalcula tudo pelos ids.
        totalCents: 100,
        precoCombo: 100,
        monteSeuCombo: [
          {
            carneId: ids.get(COXA6)!,
            lados: lados("Farofa da Casa 280g"),
            comboCents: 100,
            totalCents: 100,
          },
        ],
      }),
    );
    expect(await totalDe(r.id)).toBe(comboCents(COXA6));
  });

  it("tirar um acompanhamento derruba o preço de combo — vira soma avulsa", async () => {
    const r = await createPublicOrderRequest(
      pedido({
        submissionId: "rc3b-sem-maionese",
        monteSeuCombo: [
          { carneId: ids.get(COXA4)!, lados: { ...lados("Farofa da Casa 180g"), maionese: null } },
        ],
      }),
    );
    // 26,90 + 12,00 + 15,90 + 7,00 = 61,80 (sem desconto)
    expect(await totalDe(r.id)).toBe(6180);
  });

  it("id de carne que não é do montador é recusado", async () => {
    await expect(
      createPublicOrderRequest(
        pedido({
          submissionId: "rc3b-carne-invalida",
          monteSeuCombo: [{ carneId: ids.get(COXA2)!, lados: lados("Farofa da Casa 180g") }],
        }),
      ),
    ).rejects.toThrow(/combo indispon/i);
  });

  it("a recheada não pode ser usada como carne de combo", async () => {
    await expect(
      createPublicOrderRequest(
        pedido({
          submissionId: "rc3b-recheada",
          monteSeuCombo: [{ carneId: ids.get(RECHEADA)!, lados: lados("Farofa da Casa 180g") }],
        }),
      ),
    ).rejects.toThrow(/combo indispon/i);
  });

  it("a soma das linhas gravadas é exatamente o total autoritativo (§25)", async () => {
    const r = await createPublicOrderRequest(
      pedido({
        submissionId: "rc3b-linhas",
        monteSeuCombo: [{ carneId: ids.get(COXA6)!, lados: lados("Farofa da Casa 280g") }],
      }),
    );
    const itens = await prisma.orderRequestItem.findMany({ where: { orderRequestId: r.id } });
    expect(itens).toHaveLength(5);
    expect(itens.every((i) => Number(i.unitPriceSnapshot) >= 0)).toBe(true);
    expect(await totalDe(r.id)).toBe(comboCents(COXA6));
  });
});

describe("RC3-B · idempotência (§27)", () => {
  it("o mesmo submissionId com o mesmo combo cria UMA encomenda", async () => {
    const payload = {
      customerName: "rc3b-Cliente",
      customerPhone: "14999887766",
      requestedFor: daqui(3),
      deliveryMode: "PICKUP",
      items: [],
      submissionId: `rc3b-idem-${Date.now()}`,
      monteSeuCombo: [
        {
          carneId: ids.get(COXA4)!,
          lados: {
            arroz: ids.get("Arroz Branco")!,
            mandioca: ids.get("Mandioca Cozida com Bacon e Alho 500g")!,
            farofa: ids.get("Farofa da Casa 180g")!,
            maionese: ids.get("Maionese 350g")!,
          },
        },
      ],
    } as never;
    const a = await createPublicOrderRequest(payload);
    const b = await createPublicOrderRequest(payload);
    expect(b.id).toBe(a.id);
  });
});

describe("RC3-B · configuração do montador", () => {
  it("a família Coxa existe com exatamente 4 e 6 unidades", () => {
    expect(carnesDaFamilia("coxa")).toEqual([COXA4, COXA6]);
    expect(MSC_CARNES[COXA2]).toBeUndefined();
    expect(MSC_CARNES[RECHEADA]).toBeUndefined();
  });
});
