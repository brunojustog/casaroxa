import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  CUSTOMER_AGENT_TOOLS,
  CUSTOMER_TOOLS_BY_NAME,
  registrarTools,
  nomesDasToolsDeCliente,
  type QualquerAgentTool,
} from "@/ai/customer/registry";

/**
 * AI-SAFE-004 · a fronteira entre tool de cliente e tool de admin.
 *
 * O sistema tem 33 tools de IA que são do CHAT INTERNO do Bruno: custo, CMV, lista de
 * clientes, update_product_price, cancel_sale, register_stock_movement, draw_raffle.
 * Um cliente conversando no WhatsApp não pode alcançar nenhuma delas — nem pedindo pelo
 * nome exato.
 *
 * Hoje o registro de cliente está vazio (as tools entram na Fase C). Um teste de
 * interseção sobre conjunto vazio é trivialmente verdadeiro, então estes testes provam
 * principalmente o MECANISMO: que o registro recusa o que não deve entrar. É a fronteira
 * que precisa existir antes das tools, não depois.
 */

/**
 * Os nomes das tools de admin saem do FONTE, não de um import.
 *
 * Dois motivos: importar `@/server/ai/tools` arrasta next-auth e toda a cadeia do app
 * para dentro do teste; e ler o fonte pega o nome mesmo que a tool esteja registrada por
 * um caminho diferente em runtime. Para uma fronteira de segurança, ler o que está
 * escrito é mais forte do que perguntar ao módulo.
 */
function nomesNoFonte(...arquivos: string[]): Set<string> {
  const nomes = new Set<string>();
  for (const a of arquivos) {
    const src = fs.readFileSync(path.resolve(process.cwd(), a), "utf8");
    for (const m of src.matchAll(/name:\s*"([a-z0-9_]+)"/g)) nomes.add(m[1]);
  }
  return nomes;
}

const nomesAdmin = nomesNoFonte(
  "src/server/ai/tools.ts",
  "src/server/ai/tools.write.ts",
);

const toolFalsa = (over: Partial<QualquerAgentTool> = {}): QualquerAgentTool =>
  ({
    name: "cx_exemplo",
    description: "",
    input: { parse: (v: unknown) => v } as never,
    output: { parse: (v: unknown) => v } as never,
    readOnly: true,
    risco: "LOW",
    autoridade: "teste",
    executar: async () => undefined,
    ...over,
  }) as QualquerAgentTool;

describe("os dois registros são disjuntos", () => {
  it("interseção entre tools de cliente e de admin = vazia", () => {
    const intersecao = nomesDasToolsDeCliente().filter((n) => nomesAdmin.has(n));
    expect(intersecao).toEqual([]);
  });

  it("nenhuma tool de admin usa o prefixo cx_ — o prefixo é exclusivo do cliente", () => {
    const invasoras = [...nomesAdmin].filter((n) => n.startsWith("cx_"));
    expect(invasoras).toEqual([]);
  });

  it("toda tool de cliente registrada carrega o prefixo cx_", () => {
    for (const n of nomesDasToolsDeCliente()) expect(n.startsWith("cx_"), n).toBe(true);
  });
});

describe("as tools de admin que NUNCA podem virar tool de cliente", () => {
  // Explícito de propósito: se alguém registrar uma destas no lado do cliente, este
  // teste nomeia qual foi, em vez de só dizer "interseção não vazia".
  const PROIBIDAS = [
    "update_product_price",
    "cancel_sale",
    "register_stock_movement",
    "draw_raffle",
    "list_customers",
    "get_customer",
    "update_ingredient_cost",
    "create_coupon",
    "send_whatsapp_message",
    "calculate_suggested_price",
    "get_dashboard_summary",
    "list_recent_purchases",
  ];

  it("todas existem mesmo no registro de admin (o teste falharia calado se renomeassem)", () => {
    const ausentes = PROIBIDAS.filter((n) => !nomesAdmin.has(n));
    expect(ausentes).toEqual([]);
  });

  it("nenhuma está alcançável pelo agente de cliente", () => {
    for (const nome of PROIBIDAS) {
      expect(CUSTOMER_TOOLS_BY_NAME.has(nome), nome).toBe(false);
    }
  });

  it("o cliente pedindo pelo nome exato não resolve nada", () => {
    // Simula o modelo pedindo uma tool de admin por nome.
    for (const nome of PROIBIDAS) {
      expect(CUSTOMER_TOOLS_BY_NAME.get(nome), nome).toBeUndefined();
    }
  });
});

describe("o registro recusa o que não devia entrar", () => {
  it("tool sem o prefixo cx_ é recusada no boot", () => {
    expect(() => registrarTools([toolFalsa({ name: "update_product_price" })])).toThrow(/prefixo/i);
  });

  it("nome duplicado é recusado — impede um shadowing silencioso", () => {
    expect(() => registrarTools([toolFalsa(), toolFalsa()])).toThrow(/duas vezes/i);
  });

  it("tool de escrita não pode se declarar risco LOW", () => {
    expect(() => registrarTools([toolFalsa({ readOnly: false, risco: "LOW" })])).toThrow(/escreve/i);
  });

  it("uma tool de cliente bem-formada passa", () => {
    const m = registrarTools([toolFalsa({ name: "cx_buscar_produtos" })]);
    expect(m.has("cx_buscar_produtos")).toBe(true);
  });
});

describe("o conteúdo do registro é explícito", () => {
  // Na Fase B este bloco exigia registro VAZIO. A Fase C o preencheu legitimamente com a
  // primeira tranche read-only, então o contrato mudou de "nada entrou" para "entrou
  // exatamente isto" — continua sendo uma lista fechada, só que não vazia.
  const ESPERADAS = [
    "cx_get_public_menu",
    "cx_search_products",
    "cx_get_product",
    "cx_get_product_media",
    "cx_get_product_link",
    "cx_get_store_hours",
    "cx_get_fulfillment_availability",
  // F2 — política de entrega e retirada. Read-only, risco LOW.
  // Este teste pegou a tool nova antes de qualquer outra coisa, que é o trabalho dele:
  // a lista é EXATA de propósito, e continua exata. Tool nova entra aqui por decisão,
  // nunca por acidente.
    "cx_get_fulfillment_policy",
  ];

  it("contém exatamente as tools registradas — nada entrou por acidente", () => {
    expect(nomesDasToolsDeCliente().sort()).toEqual([...ESPERADAS].sort());
  });

  it("todas são de leitura — a Fase C não escreve nada", () => {
    for (const t of CUSTOMER_AGENT_TOOLS) expect(t.readOnly, t.name).toBe(true);
  });

  it("nenhuma é de risco acima de LOW", () => {
    for (const t of CUSTOMER_AGENT_TOOLS) expect(t.risco, t.name).toBe("LOW");
  });
});
