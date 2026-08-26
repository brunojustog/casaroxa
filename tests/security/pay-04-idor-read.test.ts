import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Corta a cadeia de import de next-auth (auth-helpers → auth → next-auth) e o
// envio real de WhatsApp — igual às suítes de integração. Não afeta o handler
// público sob teste, que não usa auth nem WhatsApp.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

import { prisma } from "@/lib/prisma";
import { GET as saleTrackingGET } from "@/app/api/public/sale/[id]/route";

/**
 * PAY-04 — IDOR de leitura: status/tracking/reorder expõem PII e pedido de
 * terceiros sem checar posse.
 *
 * Superfície: src/app/api/public/sale/[id]/route.ts (+ reorder e payments/status).
 * O handler GET faz `getPublicSaleTracking(id)` → `prisma.sale.findUnique({ where:{ id } })`
 * SEM checar sessão nem posse do pedido, e devolve `customerName` (PII do cliente),
 * os itens e o total da venda de QUALQUER pessoa que tenha o id da rota.
 *
 * Mitigação existente: o id é um cuid não-enumerável. Mas ids vazam via link de
 * tracking compartilhado no WhatsApp, cabeçalho Referer, histórico, prints, etc.
 * Basta ter o id (não é preciso adivinhar) para ler o pedido de um terceiro.
 *
 * Este teste REPRODUZ o vazamento (não corrige):
 *   - cria a Sale do "Cliente A" com customerName + itens;
 *   - invoca o handler GET público passando o id de A, SEM nenhuma sessão/posse;
 *   - asserta que a resposta EXPÕE customerName + itens + total de A.
 *
 * Comportamento SEGURO desejado (que NÃO ocorre hoje):
 *   - negar quando há sessão de um terceiro que não é dono do pedido; e/ou
 *   - NUNCA incluir `customerName` (PII) no payload público de tracking.
 * Como nenhuma dessas defesas existe, a asserção de segurança abaixo (payload
 * SEM customerName) FALHA primeiro → evidência (red).
 */

const PFX = "pay04-";
let saleAId = "";

async function clearFixtures() {
  await prisma.saleItem.deleteMany({
    where: { sale: { customerName: { startsWith: PFX } } },
  });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
}

describe("PAY-04 · IDOR de leitura no tracking público de pedidos", () => {
  beforeAll(async () => {
    await clearFixtures();

    const product = await prisma.product.create({
      data: { name: `${PFX}Frango Assado`, category: "EXTRAS" as any, salePrice: "59.90" },
      select: { id: true },
    });

    // Pedido do "Cliente A" — dados privados: nome real + itens + total.
    const saleA = await prisma.sale.create({
      data: {
        status: "ABERTA",
        customerName: `${PFX}Maria Vitima da Silva`,
        totalRevenue: "59.90",
        items: {
          create: {
            productId: product.id,
            quantity: "1.0000",
            unitPrice: "59.90",
            unitCost: "20.00",
            totalPrice: "59.90",
            totalCost: "20.00",
          },
        },
      },
      select: { id: true },
    });
    saleAId = saleA.id;
  });

  afterAll(async () => {
    await clearFixtures();
    await prisma.$disconnect();
  });

  it("terceiro SEM posse consegue ler customerName + itens + total do pedido de A", async () => {
    // Atacante = qualquer requisição pública sem sessão. O handler nem aceita
    // identidade de quem chama: basta ter o id.
    const req = new Request(`http://localhost/api/public/sale/${saleAId}`);
    const res = await saleTrackingGET(req, {
      params: Promise.resolve({ id: saleAId }),
    });
    const body = await res.json();

    // --- Prova do VAZAMENTO (estado atual, vulnerável) ---
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    // PII de terceiro exposta:
    expect(body.sale.customerName).toBe(`${PFX}Maria Vitima da Silva`);
    // Itens do pedido de terceiro expostos:
    expect(body.sale.items).toHaveLength(1);
    expect(body.sale.items[0].name).toBe(`${PFX}Frango Assado`);
    // Total do pedido de terceiro exposto:
    expect(body.sale.total).toBe(59.9);

    // --- Asserção de SEGURANÇA (comportamento desejado) ---
    // O payload público NÃO deveria conter o nome do cliente (PII). Hoje contém,
    // então esta expectativa FALHA — é a evidência (red) do finding PAY-04.
    expect(body.sale.customerName, "payload público NÃO deve conter PII (customerName)").toBeUndefined();
  });
});
