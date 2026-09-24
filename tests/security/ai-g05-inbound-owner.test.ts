import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { decidirDono, DONOS, type EntradaDeRoteamento } from "@/domain/inbound-owner";

/**
 * G0.5 — roteamento determinístico de entrada.
 *
 * O risco que este arquivo mede não é "a IA responde errado". É "duas IAs respondem a
 * mesma mensagem", que é o que acontece no dia em que alguém ligar o agente novo sem
 * desligar o legado — e que hoje nenhum teste impediria, porque a decisão não existia
 * num lugar só.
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
    legado: { habilitado: false, telefonesDeTeste: null },
    ...p,
  };
}

/** Espaço de estados varrido por inteiro — 864 combinações. */
const MATRIZ = {
  conversaEntregueAHumano: [false, true],
  modo: [null, "OFF", "lixo", "TEST_ALLOWLIST", "SHADOW", "LOW_RISK_AUTO"],
  allowlist: [null, "", TEL],
  ativadoEm: [null, ANTES, DEPOIS],
  habilitado: [false, true],
  telefonesDeTeste: [null, "", TEL, OUTRO],
} as const;

function* todosOsEstados(): Generator<EntradaDeRoteamento> {
  for (const h of MATRIZ.conversaEntregueAHumano)
    for (const modo of MATRIZ.modo)
      for (const allowlist of MATRIZ.allowlist)
        for (const ativadoEm of MATRIZ.ativadoEm)
          for (const habilitado of MATRIZ.habilitado)
            for (const telefonesDeTeste of MATRIZ.telefonesDeTeste)
              yield entrada({
                conversaEntregueAHumano: h,
                rollout: { modo, allowlist, ativadoEm },
                legado: { habilitado, telefonesDeTeste },
              });
}

const ESTADOS = [...todosOsEstados()];

describe("G0.5 §3 — exclusividade mútua: exatamente um dono", () => {
  it("a varredura é exaustiva (não passa por vacuidade)", () => {
    expect(ESTADOS.length).toBe(864);
  });

  it("em TODO estado, no máximo um entregador — e NONE é exatamente 'nenhum'", () => {
    for (const e of ESTADOS) {
      const r = decidirDono(e);
      const vetor = [r.dono === "HUMAN", r.dono === "NEW_AGENT", r.dono === "LEGACY"];
      const quantos = vetor.filter(Boolean).length;
      expect(quantos, `estado com ${quantos} entregadores: ${JSON.stringify(e)}`).toBeLessThanOrEqual(1);
      expect(DONOS).toContain(r.dono);
      expect(r.dono === "NONE").toBe(quantos === 0);
    }
  });

  it("nunca gera duas vezes: entregar pelo agente novo exclui sombra", () => {
    for (const e of ESTADOS) {
      const r = decidirDono(e);
      if (r.dono === "NEW_AGENT") expect(r.sombra).toBe(false);
    }
  });

  it("todo estado tem motivo legível", () => {
    for (const e of ESTADOS) expect(decidirDono(e).motivo.length).toBeGreaterThan(3);
  });
});

describe("G0.5 §5 — o humano sempre vence", () => {
  it("conversa assumida: nenhum modo, allowlist ou marca de ativação reabre", () => {
    for (const e of ESTADOS.filter((x) => x.conversaEntregueAHumano)) {
      const r = decidirDono(e);
      expect(r.dono, JSON.stringify(e)).toBe("HUMAN");
      expect(r.sombra, "conversa de humano não deve nem gerar sombra").toBe(false);
    }
  });

  it("inclusive no modo mais autônomo com tudo liberado", () => {
    const r = decidirDono(
      entrada({
        conversaEntregueAHumano: true,
        rollout: { modo: "FOLLOWUP_AUTONOMY", allowlist: TEL, ativadoEm: ANTES },
        legado: { habilitado: true, telefonesDeTeste: TEL },
      }),
    );
    expect(r.dono).toBe("HUMAN");
  });
});

describe("G0.5 §6 — o agente novo é fail-closed", () => {
  it("modo ausente, vazio ou inválido nunca dá posse ao agente novo", () => {
    for (const modo of [null, undefined, "", "   ", "lixo", 1, {}, [], true]) {
      const r = decidirDono(entrada({ rollout: { modo, allowlist: TEL, ativadoEm: ANTES } }));
      expect(r.dono, `modo ${JSON.stringify(modo)}`).not.toBe("NEW_AGENT");
    }
  });

  it("sem marca de ativação, nada é elegível — nem no modo mais aberto", () => {
    const r = decidirDono(entrada({ rollout: { modo: "LOW_RISK_AUTO", allowlist: TEL, ativadoEm: null } }));
    expect(r.dono).not.toBe("NEW_AGENT");
  });

  it("allowlist vazia é ZERO destinatários (AI-SAFE-001 não se repete aqui)", () => {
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

describe("G0.5 §9 — marca de ativação: o backlog não vira resposta", () => {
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

describe("G0.5 — SHADOW não pode calar o atendimento", () => {
  it("em SHADOW, quem entrega continua sendo o legado", () => {
    const r = decidirDono(
      entrada({
        rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: ANTES },
        legado: { habilitado: true, telefonesDeTeste: TEL },
      }),
    );
    expect(r.dono, "ligar SHADOW não pode virar queda silenciosa do atendente").toBe("LEGACY");
    expect(r.sombra).toBe(true);
  });

  it("SHADOW com legado desligado: ninguém entrega, mas gera sombra", () => {
    const r = decidirDono(
      entrada({
        rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: ANTES },
        legado: { habilitado: false, telefonesDeTeste: null },
      }),
    );
    expect(r.dono).toBe("NONE");
    expect(r.sombra).toBe(true);
  });
});

/**
 * §8 — diferença comportamental ZERO enquanto o rollout está OFF.
 *
 * A referência abaixo é transcrita de `attendant.service.ts`. Transcrição envelhece, então
 * o último teste fixa o texto-fonte: se o gate real mudar, este arquivo fica vermelho em
 * vez de mentir silenciosamente.
 */
function referenciaLegado(habilitado: boolean, testPhonesBruto: string | null, telefoneBruto: string): boolean {
  if (!habilitado) return false;
  const phone = telefoneBruto.replace(/\D/g, "");
  const testPhones = (testPhonesBruto ?? "")
    .split(/[,;\s]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter((p) => p.length >= 10);
  if (testPhones.length > 0 && !testPhones.some((p) => phone.endsWith(p) || p.endsWith(phone))) {
    return false;
  }
  return true;
}

describe("G0.5 §8 — com rollout OFF, o legado se comporta exatamente como hoje", () => {
  const OFFS = ESTADOS.filter(
    (e) =>
      !e.conversaEntregueAHumano &&
      (e.rollout.modo === null || e.rollout.modo === "OFF" || e.rollout.modo === "lixo"),
  );

  it("há estados OFF suficientes para a comparação valer algo", () => {
    expect(OFFS.length).toBeGreaterThan(100);
  });

  it("dono === LEGACY se e somente se o atendente responderia hoje", () => {
    for (const e of OFFS) {
      for (const telefone of [TEL, OUTRO]) {
        const r = decidirDono({ ...e, telefone });
        const hoje = referenciaLegado(
          e.legado.habilitado,
          e.legado.telefonesDeTeste as string | null,
          telefone,
        );
        expect(r.dono === "LEGACY", `divergência em ${JSON.stringify({ ...e, telefone })}`).toBe(hoje);
      }
    }
  });

  it("AI-SAFE-001 PRESERVADO: lista de teste vazia continua liberando todos", () => {
    for (const telefonesDeTeste of [null, ""]) {
      const r = decidirDono(entrada({ telefone: OUTRO, legado: { habilitado: true, telefonesDeTeste } }));
      expect(
        r.dono,
        "o defeito fail-open do legado é preservado de propósito — corrigi-lo exige GO próprio",
      ).toBe("LEGACY");
    }
  });

  it("o gate legado continua transcrito ao pé da letra — agora no roteador", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/domain/inbound-owner.ts"), "utf8");
    expect(src).toContain("telefonesDeTeste.length > 0 &&");
    expect(src).toContain(
      "!telefonesDeTeste.some((p) => telefone.endsWith(p) || p.endsWith(telefone))",
    );
  });
});

/**
 * §15 — "não deixar dois `if` independentes".
 *
 * A prova não é que o roteador existe: é que o atendente PAROU de decidir por conta
 * própria. Enquanto os gates antigos continuassem lá, haveria duas avaliações capazes de
 * divergir — e divergir, aqui, é mandar duas mensagens ou nenhuma.
 */
describe("G0.5 §15 — o atendente não decide mais posse sozinho", () => {
  const attendant = fs.readFileSync(
    path.resolve(__dirname, "../../src/server/ai/attendant.service.ts"),
    "utf8",
  );

  it("os três gates antigos saíram do atendente", () => {
    expect(attendant).not.toContain("testPhones.length > 0 &&");
    expect(attendant).not.toContain('return { action: "stored_disabled" }');
    expect(attendant).not.toContain('return { action: "stored_not_in_test" }');
    expect(attendant).not.toContain('if (conv.handedOff) return { action: "handed_off_silent" };');
  });

  it("existe exatamente UMA chamada de decisão de posse no caminho de entrada", () => {
    const chamadas = (attendant.match(/decidirDonoDaResposta\s*\(/g) ?? []).length;
    expect(chamadas).toBe(1);
  });

  it("a decisão vem ANTES de qualquer geração (cliente do modelo)", () => {
    const iDecisao = attendant.indexOf("decidirDonoDaResposta(");
    const iCliente = attendant.indexOf("const client = getClient()");
    expect(iDecisao).toBeGreaterThan(0);
    expect(iCliente).toBeGreaterThan(0);
    expect(iDecisao, "gerar antes de decidir é gastar antes de saber se pode").toBeLessThan(iCliente);
  });

  it("a gravação da mensagem continua ANTES da decisão — histórico não depende de posse", () => {
    const iGravacao = attendant.indexOf("prisma.waMessage.create(");
    const iDecisao = attendant.indexOf("decidirDonoDaResposta(");
    expect(iGravacao).toBeGreaterThan(0);
    expect(iGravacao).toBeLessThan(iDecisao);
  });
});
