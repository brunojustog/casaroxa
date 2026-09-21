import { describe, it, expect } from "vitest";
import {
  lerModo,
  lerAllowlist,
  normalizarTelefone,
  mesmoTelefone,
  decidir,
  permite,
  MODOS,
  type Contexto,
} from "./ai-rollout";

/**
 * Testes adversariais do gate de alcance da IA.
 *
 * Cada bloco corresponde a um achado real (docs/ai-service/SECURITY.md). O teste não
 * existe pra confirmar que o código faz o que escrevi — existe pra provar que o defeito
 * do atendente legado não pode voltar.
 */

const BRUNO = "5514996632710";
const ONTEM = new Date("2026-09-20T12:00:00Z");
const HOJE = new Date("2026-09-21T12:00:00Z");
const ATIVADO = new Date("2026-09-21T00:00:00Z");

const ctx = (over: Partial<Contexto> = {}): Contexto => ({
  modo: "TEST_ALLOWLIST",
  allowlist: BRUNO,
  telefone: BRUNO,
  mensagemEm: HOJE,
  ativadoEm: ATIVADO,
  ...over,
});

describe("AI-SAFE-001 · allowlist vazia NUNCA libera todo mundo", () => {
  it("o defeito do legado: lista vazia não pode virar 'todos'", () => {
    const d = decidir(ctx({ allowlist: "" }));
    expect(d.entregar).toBe(false);
    expect(d.gerar).toBe(false);
    expect(d.motivo).toMatch(/allowlist vazia/i);
  });

  it("null, undefined e espaço em branco também são zero destinatários", () => {
    for (const vazio of [null, undefined, "   ", "\n", ",,,", ";"]) {
      expect(decidir(ctx({ allowlist: vazio })).entregar, String(vazio)).toBe(false);
    }
  });

  it("lixo que não é telefone não vira curinga", () => {
    for (const lixo of ["abc", "123", "todos", "*", "%", "0"]) {
      expect(decidir(ctx({ allowlist: lixo })).entregar, lixo).toBe(false);
    }
  });

  it("telefone fora da lista não recebe", () => {
    expect(decidir(ctx({ telefone: "5511988887777" })).entregar).toBe(false);
  });

  it("telefone na lista recebe — o modo tem que continuar servindo pra alguma coisa", () => {
    const d = decidir(ctx());
    expect(d.gerar).toBe(true);
    expect(d.entregar).toBe(true);
  });
});

describe("o modo é explícito — ambiguidade cai em OFF", () => {
  it("ausente, null, vazio e desconhecido são OFF", () => {
    for (const m of [undefined, null, "", "  ", "LIGADO", "on", "true", "ENABLED", 1, {}, []]) {
      expect(lerModo(m), JSON.stringify(m)).toBe("OFF");
      expect(decidir(ctx({ modo: m })).entregar, JSON.stringify(m)).toBe(false);
    }
  });

  it("caixa e espaço não quebram um modo legítimo", () => {
    expect(lerModo(" shadow ")).toBe("SHADOW");
    expect(lerModo("Order_Autonomy")).toBe("ORDER_AUTONOMY");
  });

  it("todo modo declarado é reconhecido por ele mesmo", () => {
    for (const m of MODOS) expect(lerModo(m)).toBe(m);
  });
});

describe("AI-SAFE-003 · o backlog histórico nunca dispara", () => {
  it("mensagem anterior à ativação não é elegível nem no modo mais autônomo", () => {
    const d = decidir(ctx({ modo: "FOLLOWUP_AUTONOMY", mensagemEm: ONTEM }));
    expect(d.gerar).toBe(false);
    expect(d.motivo).toMatch(/backlog|anterior/i);
  });

  it("sem marca d'água, NADA é elegível — ausência não libera o passado", () => {
    expect(decidir(ctx({ ativadoEm: null })).gerar).toBe(false);
    expect(decidir(ctx({ modo: "ORDER_AUTONOMY", ativadoEm: null })).gerar).toBe(false);
  });

  it("a fronteira é estrita: exatamente na marca ainda é passado", () => {
    expect(decidir(ctx({ mensagemEm: ATIVADO })).gerar).toBe(false);
    expect(decidir(ctx({ mensagemEm: new Date(ATIVADO.getTime() + 1) })).gerar).toBe(true);
  });

  it("as 1.640 mensagens represadas geram ZERO envios ao ligar agora", () => {
    // Backlog real medido em produção: mensagens antigas, mesmo telefone autorizado.
    const backlog = Array.from({ length: 1640 }, (_, i) => ({
      mensagemEm: new Date(ATIVADO.getTime() - (i + 1) * 60_000),
    }));
    const enviados = backlog.filter((m) => decidir(ctx({ mensagemEm: m.mensagemEm })).entregar);
    expect(enviados).toHaveLength(0);
  });

  it("mensagem nova depois da marca segue elegível normalmente", () => {
    expect(decidir(ctx({ mensagemEm: HOJE })).entregar).toBe(true);
  });
});

describe("SHADOW gera e não entrega", () => {
  it("responde internamente, mas não manda pro cliente", () => {
    const d = decidir(ctx({ modo: "SHADOW", allowlist: "" }));
    expect(d.gerar).toBe(true);
    expect(d.entregar).toBe(false);
  });

  it("mas SHADOW também respeita a marca d'água", () => {
    expect(decidir(ctx({ modo: "SHADOW", mensagemEm: ONTEM })).gerar).toBe(false);
  });
});

describe("comparação de telefone é estrita — não é endsWith solto", () => {
  it("tolera o nono dígito: 14 96632710 é a mesma linha que 14 996632710", () => {
    expect(mesmoTelefone("1496632710", "14996632710")).toBe(true);
    expect(mesmoTelefone("5514996632710", "1496632710")).toBe(true);
  });

  it("tolera DDI e formatação", () => {
    expect(mesmoTelefone("+55 (14) 99663-2710", "5514996632710")).toBe(true);
  });

  it("DDD diferente é outra pessoa", () => {
    expect(mesmoTelefone("11996632710", "14996632710")).toBe(false);
  });

  it("sufixo coincidente NÃO casa — era a falha do gate legado", () => {
    // O legado fazia `phone.endsWith(p) || p.endsWith(phone)`.
    expect(mesmoTelefone("14996632710", "11996632710")).toBe(false);
    expect(mesmoTelefone("996632710", "14996632710")).toBe(false);
  });

  it("número curto demais é inválido, não curinga", () => {
    expect(normalizarTelefone("2710")).toBeNull();
    expect(mesmoTelefone("2710", "14996632710")).toBe(false);
  });

  it("a allowlist descarta inválidos e mantém os bons", () => {
    expect(lerAllowlist("5514996632710, lixo, 2710, 11988887777")).toEqual([
      "14996632710",
      "11988887777",
    ]);
  });
});

describe("a escada de capacidades", () => {
  it("modo baixo não confirma pedido", () => {
    expect(permite("LOW_RISK_AUTO", "responder")).toBe(true);
    expect(permite("LOW_RISK_AUTO", "rascunho")).toBe(false);
    expect(permite("LOW_RISK_AUTO", "confirmar_pedido")).toBe(false);
  });

  it("ORDER_AUTONOMY confirma, mas não dispara follow-up", () => {
    expect(permite("ORDER_AUTONOMY", "confirmar_pedido")).toBe(true);
    expect(permite("ORDER_AUTONOMY", "followup")).toBe(false);
  });

  it("TEST_ALLOWLIST e SHADOW não autorizam capacidade nenhuma sozinhos", () => {
    for (const c of ["responder", "rascunho", "confirmar_pedido", "followup"] as const) {
      expect(permite("TEST_ALLOWLIST", c), c).toBe(false);
      expect(permite("SHADOW", c), c).toBe(false);
    }
  });

  it("modo inválido não permite nada", () => {
    for (const c of ["responder", "rascunho", "confirmar_pedido", "followup"] as const) {
      expect(permite("QUALQUER_COISA", c), c).toBe(false);
      expect(permite(null, c), c).toBe(false);
    }
  });
});
