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
 * §8 (G0.5) + §2 (G0.6) — diferença comportamental enquanto o rollout está OFF.
 *
 * A função abaixo é o comportamento ANTIGO, com o fail-open do AI-SAFE-001 dentro. Ela não
 * é mais o alvo: ela é a linha de base contra a qual se mede o que a G0.6 mudou de
 * propósito. A afirmação agora tem duas partes, e as duas precisam ser verdadeiras:
 *
 *   1. onde a lista de teste tem número válido  →  diff = 0  (é a config de produção)
 *   2. onde a lista está vazia                  →  diff = 1, e é EXATAMENTE a correção
 *
 * Medir só a primeira esconderia a correção; medir só a segunda esconderia a regressão.
 */
function referenciaLegadoANTIGA(habilitado: boolean, testPhonesBruto: string | null, telefoneBruto: string): boolean {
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

  /** Só os estados com lista de teste que produz número válido — a forma da produção. */
  const COM_LISTA = OFFS.filter((e) => typeof e.legado.telefonesDeTeste === "string" && e.legado.telefonesDeTeste.length >= 10);

  it("§2 — com lista de teste válida, diff = 0 contra o comportamento antigo", () => {
    expect(COM_LISTA.length).toBeGreaterThan(30);
    for (const e of COM_LISTA) {
      for (const telefone of [TEL, OUTRO]) {
        const r = decidirDono({ ...e, telefone });
        const antes = referenciaLegadoANTIGA(
          e.legado.habilitado,
          e.legado.telefonesDeTeste as string | null,
          telefone,
        );
        expect(r.dono === "LEGACY", `divergência em ${JSON.stringify({ ...e, telefone })}`).toBe(antes);
      }
    }
  });

  it("§1 — a ÚNICA divergência do comportamento antigo é a lista vazia", () => {
    const divergencias: string[] = [];
    for (const e of OFFS) {
      for (const telefone of [TEL, OUTRO]) {
        const agora = decidirDono({ ...e, telefone }).dono === "LEGACY";
        const antes = referenciaLegadoANTIGA(
          e.legado.habilitado,
          e.legado.telefonesDeTeste as string | null,
          telefone,
        );
        if (agora !== antes) {
          const lista = (e.legado.telefonesDeTeste ?? "") as string;
          divergencias.push(`habilitado=${e.legado.habilitado} lista=${JSON.stringify(lista)}`);
          // Toda divergência tem de ser: antes respondia, agora não, e a lista era vazia.
          expect(antes).toBe(true);
          expect(agora).toBe(false);
          expect(lista.replace(/\D/g, "").length, "só lista vazia pode divergir").toBeLessThan(10);
        }
      }
    }
    expect(divergencias.length, "a correção tem de aparecer em algum lugar").toBeGreaterThan(0);
  });

  it("AI-SAFE-001 FECHADO: lista de teste vazia agora é NINGUÉM", () => {
    for (const telefonesDeTeste of [null, "", "   ", "abc", "123"]) {
      const r = decidirDono(entrada({ telefone: OUTRO, legado: { habilitado: true, telefonesDeTeste } }));
      expect(r.dono, `lista ${JSON.stringify(telefonesDeTeste)}`).toBe("NONE");
      expect(r.codigo).toBe("stored_empty_test_list");
    }
  });

  it("o roteador NÃO decide elegibilidade do legado — delega à autoridade canônica", () => {
    const router = fs.readFileSync(path.resolve(__dirname, "../../src/domain/inbound-owner.ts"), "utf8");
    expect(router).toContain("elegibilidadeDoLegado(");
    expect(router, "réplica do gate dentro do roteador é o que a G0.6 removeu").not.toContain(
      "telefonesDeTeste.length > 0 &&",
    );
  });
});

/**
 * §5 (G0.6) — o caso adversarial que a correção cria.
 *
 * É o estado em que o sistema antigo era mais perigoso: atendente ligado, lista apagada.
 * Antes, isso liberava a IA para a base inteira. Agora não sai nada de lugar nenhum.
 */
describe("G0.6 §5 — legado ligado com lista vazia: ninguém responde", () => {
  it("owner = NONE, legado = 0, agente novo = 0", () => {
    const r = decidirDono(
      entrada({
        conversaEntregueAHumano: false,
        rollout: { modo: null, allowlist: null, ativadoEm: null },
        legado: { habilitado: true, telefonesDeTeste: "" },
      }),
    );
    expect(r.dono).toBe("NONE");
    expect(r.sombra, "sem sombra também — rollout OFF não gera nada").toBe(false);
    expect(r.codigo).toBe("stored_empty_test_list");
  });

  it("vale para qualquer telefone, não só o de teste", () => {
    for (const telefone of [TEL, OUTRO, "5511999998888", "14996632710"]) {
      const r = decidirDono(entrada({ telefone, legado: { habilitado: true, telefonesDeTeste: null } }));
      expect(r.dono, `telefone ${telefone}`).toBe("NONE");
    }
  });
});

/**
 * §6 (G0.6) — SHADOW NÃO É DONO DE ENTREGA. Formalizado como invariante, não como
 * comentário: sombra nunca aparece como `dono`, e nunca suprime quem entregaria.
 */
describe("G0.6 §6 — SHADOW é sidecar, nunca dono de entrega", () => {
  it("`sombra` nunca é um valor de `dono`", () => {
    for (const e of ESTADOS) {
      const r = decidirDono(e);
      expect(DONOS).toContain(r.dono);
      expect(r.dono as string).not.toBe("SHADOW");
    }
  });

  it("ligar SHADOW não muda o dono em NENHUM estado", () => {
    for (const e of ESTADOS) {
      const semSombra = decidirDono({ ...e, rollout: { ...e.rollout, modo: "OFF" } });
      const comSombra = decidirDono({ ...e, rollout: { ...e.rollout, modo: "SHADOW" } });
      expect(
        comSombra.dono,
        `SHADOW mudou a posse — isso seria supressão do legado: ${JSON.stringify(e)}`,
      ).toBe(semSombra.dono);
    }
  });

  it("SHADOW só acende quando há marca de ativação — não gera por acidente", () => {
    const semMarca = decidirDono(
      entrada({ rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: null } }),
    );
    expect(semMarca.sombra).toBe(false);

    const comMarca = decidirDono(
      entrada({ rollout: { modo: "SHADOW", allowlist: TEL, ativadoEm: ANTES } }),
    );
    expect(comMarca.sombra).toBe(true);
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
