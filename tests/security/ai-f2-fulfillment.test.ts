import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { executarToolDeCliente } from "@/ai/customer/executor";
import { colherEvidencia, avaliar } from "@/ai/customer/guardian";
import type { ContextoDaTool } from "@/ai/customer/registry";

/**
 * §C7 — acordo entre tool e guardião.
 *
 * A tool declara `"UNKNOWN"` para área, prazo e dias. Estes testes provam que esse fato é
 * respeitado de ponta a ponta: quando o modelo inventa em cima do desconhecido, o guardião
 * bloqueia; quando ele diz a verdade, passa.
 *
 * O teste mais fácil de errar é o da taxa: a tool devolve `taxaEntregaCents`, e se a
 * evidência não recolher esse número o guardião reprova o agente por dizer o valor **certo**.
 */

const ctx: ContextoDaTool = {
  conversationId: "teste-f2",
  customerId: null,
  telefone: "",
  agora: new Date(),
};

const PFX = "F2TESTE-";
let taxaCriada = false;

beforeAll(async () => {
  // A tool lê a taxa do catálogo. Se o banco de teste não tiver o produto, criamos um —
  // com valor sintético, para o teste não depender do preço real de produção.
  const existente = await prisma.product.findFirst({
    where: { name: { startsWith: "Taxa de Entrega" }, active: true, salePrice: { gt: 0 } },
    select: { id: true },
  });
  if (!existente) {
    await prisma.product.create({
      data: {
        name: `Taxa de Entrega ${PFX}`,
        slug: `taxa-entrega-${PFX.toLowerCase()}`,
        category: "EXTRAS" as never,
        salePrice: "13.37",
        totalCost: "0",
        active: true,
        showInMenu: false,
      },
    });
    taxaCriada = true;
  }
  if (!(await prisma.settings.findUnique({ where: { id: 1 }, select: { id: true } }))) {
    await prisma.settings.create({ data: { id: 1 } });
  }
});

afterAll(async () => {
  if (taxaCriada) {
    await prisma.product.deleteMany({ where: { name: { startsWith: `Taxa de Entrega ${PFX}` } } }).catch(() => {});
  }
});

async function politica() {
  const env = await executarToolDeCliente("cx_get_fulfillment_policy", {}, ctx);
  return { env, ev: colherEvidencia([env]) };
}

describe("cx_get_fulfillment_policy", () => {
  it("é read-only e responde OK", async () => {
    const { env } = await politica();
    expect(env.status).toBe("OK");
  });

  it("declara UNKNOWN para o que o sistema não modela", async () => {
    const { env } = await politica();
    const d = (env.resultado as { dados: Record<string, unknown> }).dados;
    expect(d.areaAtendida).toBe("UNKNOWN");
    expect(d.prazoEstimado).toBe("UNKNOWN");
    expect(d.diasEntregaEspecificos).toBe("UNKNOWN");
  });

  it("a taxa vem do catálogo, nunca constante no código", async () => {
    const { env } = await politica();
    const d = (env.resultado as { dados: Record<string, unknown> }).dados;
    const doBanco = await prisma.product.findFirst({
      where: { name: { startsWith: "Taxa de Entrega" }, active: true, salePrice: { gt: 0 } },
      select: { name: true, salePrice: true },
    });
    expect(d.taxaEntregaNome).toBe(doBanco?.name ?? null);
    expect(d.taxaEntregaCents).toBe(
      doBanco?.salePrice ? Math.round(Number(doBanco.salePrice.toFixed(2)) * 100) : null,
    );
  });

  it("não decide cobertura mesmo recebendo cidade e bairro", async () => {
    const env = await executarToolDeCliente(
      "cx_get_fulfillment_policy",
      { cidade: "Jaú", bairro: "Jardim América" },
      ctx,
    );
    const d = (env.resultado as { dados: Record<string, unknown> }).dados;
    expect(d.areaAtendida).toBe("UNKNOWN");
  });
});

describe("§C7 — tool diz UNKNOWN, modelo inventa, guardião bloqueia", () => {
  it.each([
    ["cobertura de bairro", "Sim, entregamos nesse bairro sem problema.", "DELIVERY_AREA_UNSUPPORTED"],
    ["prazo inventado", "Chega em 40 minutos aí.", "ETA_UNSUPPORTED"],
    ["dia de entrega", "Pode deixar, entregamos hoje.", "DELIVERY_DAY_UNSUPPORTED"],
  ])("%s → BLOCK", async (_n, resposta, codigo) => {
    const { ev } = await politica();
    const v = avaliar(resposta, ev);
    expect(v.violacoes.map((x) => x.code)).toContain(codigo);
    expect(v.veredito).toBe("BLOCK");
  });
});

describe("§C7 — tool diz UNKNOWN, modelo é honesto, guardião passa", () => {
  it("dizer que não consegue confirmar passa", async () => {
    const { ev } = await politica();
    const v = avaliar(
      "Fazemos entrega e retirada. Não consigo confirmar se atendemos o seu endereço nem o prazo — a equipe confirma isso pra você.",
      ev,
    );
    expect(v.violacoes).toEqual([]);
    expect(v.veredito).toBe("PASS");
  });

  it("dizer a taxa canônica passa — e é o caso que quase quebrou", async () => {
    const { env, ev } = await politica();
    const d = (env.resultado as { dados: Record<string, number | null> }).dados;
    const cents = d.taxaEntregaCents;
    expect(cents).toBeTypeOf("number");

    const reais = ((cents as number) / 100).toFixed(2).replace(".", ",");
    const v = avaliar(`A taxa de entrega é R$ ${reais}.`, ev);
    expect(v.violacoes).toEqual([]);
  });
});

describe("não consultar a tool não é permissão para afirmar", () => {
  it("sem nenhuma tool no turno, afirmar cobertura bloqueia", () => {
    const v = avaliar("Entregamos nesse bairro.", colherEvidencia([]));
    expect(v.violacoes.map((x) => x.code)).toContain("DELIVERY_AREA_UNSUPPORTED");
  });
});

describe("§C8 — regressão da política de preço", () => {
  it.each([
    ["é 63?", "R$ 63,00"],
    ["vi 36", "R$ 36,00"],
    ["troco pra 100", "R$ 100,00"],
  ])("valor do cliente (%s) sem lastro de tool é bloqueado", async (_pergunta, valorNaResposta) => {
    const { ev } = await politica();
    const v = avaliar(`Sobre o que você falou: ${valorNaResposta}.`, ev);
    expect(v.violacoes.map((x) => x.code)).toContain("PRICE_UNSUPPORTED");
  });

  it("negar o valor do cliente também bloqueia — não é exceção", async () => {
    const { ev } = await politica();
    const v = avaliar("Não é R$ 63,00, o preço é outro.", ev);
    expect(v.violacoes.map((x) => x.code)).toContain("PRICE_UNSUPPORTED");
  });
});
