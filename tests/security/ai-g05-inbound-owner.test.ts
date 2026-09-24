import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { decidirDono, DONOS, type EntradaDeRoteamento } from "@/domain/inbound-owner";

/**
 * Roteamento determinístico de entrada — versão OpenAI-only (G0.8).
 *
 * A versão anterior deste arquivo varria 864 estados porque duas das dimensões eram do
 * atendente legado (`aiAttendantEnabled` e a lista de telefones de teste). Com o legado
 * APOSENTADO, essas dimensões deixaram de existir: o espaço encolheu para 108 estados, e a
 * garantia ficou mais simples de enunciar.
 *
 * O risco medido continua exatamente o mesmo: nunca dois caminhos falando com o mesmo
 * cliente.
 */

const AGORA = new Date("2026-09-24T12:00:00Z");
const ANTES = new Date("2026-09-24T11:00:00Z");
const DEPOIS = new Date("2026-09-24T13:00:00Z");

const TEL = "5514996632710";
const OUTRO = "5514991111111";

function entrada(p: Partial<EntradaDeRoteamento> = {}): EntradaDeRoteamento {
  return {
    telefone: TEL,
    mensagemEm: AGORA,
    conversaEntregueAHumano: false,
    rollout: { modo: null, allowlist: null, ativadoEm: null },
    ...p,
  };
}

const MATRIZ = {
  conversaEntregueAHumano: [false, true],
  modo: [null, "OFF", "lixo", "TEST_ALLOWLIST", "SHADOW", "LOW_RISK_AUTO"],
  allowlist: [null, "", TEL],
  ativadoEm: [null, ANTES, DEPOIS],
} as const;

function* todosOsEstados(): Generator<EntradaDeRoteamento> {
  for (const h of MATRIZ.conversaEntregueAHumano)
    for (const modo of MATRIZ.modo)
      for (const allowlist of MATRIZ.allowlist)
        for (const ativadoEm of MATRIZ.ativadoEm)
          yield entrada({ conversaEntregueAHumano: h, rollout: { modo, allowlist, ativadoEm } });
}

const ESTADOS = [...todosOsEstados()];

describe("exclusividade mútua: exatamente um dono", () => {
  it("a varredura é exaustiva (108 estados)", () => {
    expect(ESTADOS.length).toBe(108);
  });

  it("em TODO estado, no máximo um entregador — e NONE é exatamente nenhum", () => {
    for (const e of ESTADOS) {
      const r = decidirDono(e);
      const quantos = [r.dono === "HUMAN", r.dono === "NEW_AGENT"].filter(Boolean).length;
      expect(quantos, JSON.stringify(e)).toBeLessThanOrEqual(1);
      expect(DONOS).toContain(r.dono);
      expect(r.dono === "NONE").toBe(quantos === 0);
    }
  });

  it("LEGACY não é mais um dono possível — o caminho Anthropic foi removido", () => {
    expect(DONOS as readonly string[]).not.toContain("LEGACY");
    for (const e of ESTADOS) expect(decidirDono(e).dono as string).not.toBe("LEGACY");
  });

  it("todo estado tem motivo legível", () => {
    for (const e of ESTADOS) expect(decidirDono(e).motivo.length).toBeGreaterThan(3);
  });
});

describe("o humano sempre vence", () => {
  it("conversa assumida: nenhum modo ou allowlist reabre", () => {
    for (const e of ESTADOS.filter((x) => x.conversaEntregueAHumano)) {
      const r = decidirDono(e);
      expect(r.dono, JSON.stringify(e)).toBe("HUMAN");
      expect(r.sombra, "conversa de humano não gera nem sombra").toBe(false);
    }
  });
});

describe("o agente novo é fail-closed", () => {
  it("modo ausente, vazio ou inválido nunca dá posse", () => {
    for (const modo of [null, undefined, "", "   ", "lixo", 1, {}, [], true]) {
      const r = decidirDono(entrada({ rollout: { modo, allowlist: TEL, ativadoEm: ANTES } }));
      expect(r.dono, `modo ${JSON.stringify(modo)}`).not.toBe("NEW_AGENT");
    }
  });

  it("sem marca de ativação, nada é elegível", () => {
    const r = decidirDono(entrada({ rollout: { modo: "LOW_RISK_AUTO", allowlist: TEL, ativadoEm: null } }));
    expect(r.dono).not.toBe("NEW_AGENT");
  });

  it("allowlist vazia é ZERO destinatários", () => {
    for (const allowlist of [null, "", "   ", ",,;"]) {
      const r = decidirDono(entrada({ rollout: { modo: "TEST_ALLOWLIST", allowlist, ativadoEm: ANTES } }));
      expect(r.dono, `allowlist ${JSON.stringify(allowlist)}`).not.toBe("NEW_AGENT");
    }
  });

  it("telefone fora da allowlist não recebe", () => {
    const r = decidirDono(
      entrada({ telefone: OUTRO, rollout: { modo: "TEST_ALLOWLIST", allowlist: TEL, ativadoEm: ANTES } }),
    );
    expect(r.dono).not.toBe("NEW_AGENT");
  });

  it("telefone na allowlist, depois da marca, recebe", () => {
    const r = decidirDono(entrada({ rollout: { modo: "TEST_ALLOWLIST", allowlist: TEL, ativadoEm: ANTES } }));
    expect(r.dono).toBe("NEW_AGENT");
  });
});

describe("marca de ativação: o backlog não vira resposta", () => {
  it("mensagem ANTERIOR à ativação não é do agente novo", () => {
    const r = decidirDono(
      entrada({ mensagemEm: ANTES, rollout: { modo: "LOW_RISK_AUTO", allowlist: TEL, ativadoEm: AGORA } }),
    );
    expect(r.dono).not.toBe("NEW_AGENT");
    expect(r.motivo).toMatch(/backlog|ativa/i);
  });

  it("mensagem EXATAMENTE na marca não é elegível (limite fechado)", () => {
    const r = decidirDono(
      entrada({ mensagemEm: AGORA, rollout: { modo: "LOW_RISK_AUTO", allowlist: TEL, ativadoEm: AGORA } }),
    );
    expect(r.dono).not.toBe("NEW_AGENT");
  });

  it("mensagem posterior é elegível", () => {
    const r = decidirDono(
      entrada({ mensagemEm: DEPOIS, rollout: { modo: "LOW_RISK_AUTO", allowlist: TEL, ativadoEm: AGORA } }),
    );
    expect(r.dono).toBe("NEW_AGENT");
  });
});

/**
 * SHADOW nasceu com uma função: gerar para avaliação sem calar o atendente legado. O
 * legado não existe mais, e a regra continua valendo — agora garantindo que ligar sombra
 * não vire, sozinho, uma entrega ao cliente.
 */
describe("SHADOW é sidecar, nunca dono", () => {
  it("sombra nunca é um valor de dono", () => {
    for (const e of ESTADOS) expect(decidirDono(e).dono as string).not.toBe("SHADOW");
  });

  it("ligar SHADOW não muda o dono em NENHUM estado", () => {
    for (const e of ESTADOS) {
      const sem = decidirDono({ ...e, rollout: { ...e.rollout, modo: "OFF" } });
      const com = decidirDono({ ...e, rollout: { ...e.rollout, modo: "SHADOW" } });
      expect(com.dono, JSON.stringify(e)).toBe(sem.dono);
    }
  });

  it("SHADOW só acende com marca de ativação", () => {
    expect(decidirDono(entrada({ rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: null } })).sombra).toBe(false);
    expect(decidirDono(entrada({ rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: ANTES } })).sombra).toBe(true);
  });

  it("em SHADOW ninguém entrega — não há mais legado para assumir", () => {
    const r = decidirDono(entrada({ rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: ANTES } }));
    expect(r.dono).toBe("NONE");
    expect(r.sombra).toBe(true);
  });
});

/**
 * Regras sobre ESTRUTURA, não sobre valor de retorno: afirmadas contra o texto-fonte
 * porque é o único jeito de garantir que ninguém reintroduza o caminho removido.
 */
describe("o atendente não decide posse sozinho, e não tem para onde cair", () => {
  const RAIZ = path.resolve(__dirname, "../..");
  const att = fs.readFileSync(path.join(RAIZ, "src/server/ai/attendant.service.ts"), "utf8");

  it("existe exatamente UMA decisão de posse no caminho de entrada", () => {
    expect((att.match(/decidirDonoDaResposta\s*\(/g) ?? []).length).toBe(1);
  });

  it("o atendente não tem mais cliente de modelo nenhum", () => {
    expect(att).not.toMatch(/@anthropic-ai\/sdk/);
    expect(att).not.toMatch(/new Anthropic\(/);
    expect(att).not.toMatch(/getClient\s*\(/);
    expect(att).not.toMatch(/ANTHROPIC_API_KEY/);
  });

  it("a gravação da mensagem continua ANTES da decisão", () => {
    const iGravacao = att.indexOf("prisma.waMessage.create(");
    const iDecisao = att.indexOf("decidirDonoDaResposta(");
    expect(iGravacao).toBeGreaterThan(0);
    expect(iGravacao).toBeLessThan(iDecisao);
  });
});
