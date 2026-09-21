import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { PUBLICAMENTE_A_VENDA } from "@/server/services/public-merchandise";
import { toolsDeClienteParaOpenAI, paraFunctionTool } from "@/ai/customer/openai-adapter";
import { CUSTOMER_AGENT_TOOLS } from "@/ai/customer/registry";

vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn() }));

/**
 * Duas coisas independentes que fecham a Fase C.
 *
 * 1. Defesa em profundidade (§24): mesmo antes da Fase D trocar o runtime, o contexto
 *    do atendente LEGADO já não pode carregar produto oculto. O alvo de longo prazo
 *    continua sendo tirar o catálogo do prompt — mas o vazamento fecha agora.
 *
 * 2. O adaptador da OpenAI gera schema válido a partir das tools, SEM chamar a API.
 */

const PFX = "legacy002-";

beforeAll(async () => {
  await limpar();
  await prisma.product.createMany({
    data: [
      {
        name: `${PFX}oculto caro`,
        category: "FRANGO" as never,
        salePrice: "99.90",
        totalCost: "0",
        active: true,
        showInMenu: false,
      },
      {
        name: `${PFX}publico`,
        category: "FRANGO" as never,
        salePrice: "10.00",
        totalCost: "0",
        active: true,
        showInMenu: true,
      },
    ],
  });
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

async function limpar() {
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
}

describe("o filtro do contexto legado é o mesmo do site", () => {
  it("a constante compartilhada exige showInMenu, active e preço", () => {
    expect(PUBLICAMENTE_A_VENDA).toMatchObject({ showInMenu: true, active: true });
    expect(PUBLICAMENTE_A_VENDA.salePrice).toEqual({ gt: 0 });
  });

  it("aplicada ao banco, o oculto não entra e o público entra", async () => {
    const nomes = (
      await prisma.product.findMany({
        where: { ...PUBLICAMENTE_A_VENDA, name: { startsWith: PFX } },
        select: { name: true },
      })
    ).map((p) => p.name);

    expect(nomes).toContain(`${PFX}publico`);
    expect(nomes).not.toContain(`${PFX}oculto caro`);
  });

  it("o filtro ANTIGO deixava o oculto passar — é o que mudou", async () => {
    const antigo = await prisma.product.findMany({
      where: { active: true, salePrice: { gt: 0 }, name: { startsWith: PFX } },
      select: { name: true },
    });
    // Demonstra o defeito de origem: a condição antiga não distinguia os dois.
    expect(antigo.map((p) => p.name)).toContain(`${PFX}oculto caro`);
  });

  it("nenhuma consulta de produto do atendente usa o filtro antigo", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/server/ai/attendant.service.ts", "utf8");
    // O `where` do catálogo agora é a constante; não pode ter voltado a condição solta.
    expect(src).toContain("where: PUBLICAMENTE_A_VENDA");
    expect(src).not.toMatch(/where:\s*\{\s*active:\s*true,\s*salePrice:\s*\{\s*gt:\s*0\s*\}\s*\}/);
  });
});

describe("adaptador OpenAI — schema sem chamar a API", () => {
  it("toda tool de cliente vira function tool", () => {
    const tools = toolsDeClienteParaOpenAI();
    expect(tools).toHaveLength(CUSTOMER_AGENT_TOOLS.length);
    expect(tools.length).toBeGreaterThan(0);
  });

  it("cada uma carrega nome e descrição", () => {
    for (const t of toolsDeClienteParaOpenAI()) {
      const d = t as unknown as { name: string; description?: string };
      expect(d.name.startsWith("cx_"), d.name).toBe(true);
      expect(String(d.description ?? "").length).toBeGreaterThan(20);
    }
  });

  it("a descrição diz o que a tool NÃO estabelece — evita o modelo prometer demais", () => {
    const busca = CUSTOMER_AGENT_TOOLS.find((t) => t.name === "cx_search_products")!;
    expect(busca.description).toMatch(/NÃO ESTABELECE/);
    const disp = CUSTOMER_AGENT_TOOLS.find((t) => t.name === "cx_get_fulfillment_availability")!;
    expect(disp.description).toMatch(/estoque/i);
  });

  it("o adaptador não executa a tool pelo SDK", () => {
    const t = paraFunctionTool(CUSTOMER_AGENT_TOOLS[0]) as unknown as {
      $callback?: (a: unknown) => unknown;
    };
    if (typeof t.$callback === "function") {
      expect(() => t.$callback!({})).toThrow(/executarToolDeCliente/);
    }
  });
});
