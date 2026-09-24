import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { decidirDonoDaResposta } from "@/server/ai/inbound-router.service";

/**
 * G0.5 §10/§11 — o desligamento é IMEDIATO e NÃO CACHEADO.
 *
 * "Tem kill switch" só vale alguma coisa se for possível dizer QUANDO ele passa a valer.
 * Um cache de 30 segundos transforma "desliga agora" em "desliga daqui a pouco", e num
 * incidente real a diferença entre as duas frases são as mensagens enviadas no meio.
 *
 * Este arquivo prova três coisas distintas, e vale separar porque elas falham por motivos
 * diferentes:
 *
 *   1. DINÂMICO  — virar a chave no banco muda a decisão na chamada seguinte, no MESMO
 *                  processo, sem reimportar módulo, sem restart, sem redeploy.
 *   2. CONTAGEM  — com a chave em OFF, o número de chamadas ao provedor é ZERO. Não
 *                  "bloqueadas depois": não acontecem.
 *   3. ESTÁTICO  — não existe primitiva de cache no caminho de leitura. O teste dinâmico
 *                  sozinho não pegaria um cache com TTL maior que a duração do teste.
 *
 * Roda contra o banco de staging (5544). Nenhuma chamada paga: o provedor é um contador.
 */

const TEL = "5514996632710";
const DEPOIS_DA_MARCA = () => new Date(Date.now() + 60_000);

/** Guardado para ser devolvido intacto — inclusive `aiAttendantTestPhones` (AI-SAFE-001). */
let original: {
  aiRolloutMode: string | null;
  aiRolloutAllowlist: string | null;
  aiActivationAt: Date | null;
  aiAttendantEnabled: boolean;
  aiAttendantTestPhones: string | null;
};

beforeAll(async () => {
  original = await prisma.settings.findUniqueOrThrow({
    where: { id: 1 },
    select: {
      aiRolloutMode: true,
      aiRolloutAllowlist: true,
      aiActivationAt: true,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: true,
    },
  });
});

afterAll(async () => {
  await prisma.settings.update({ where: { id: 1 }, data: original });
  await prisma.$disconnect();
});

async function ligar(modo: string) {
  await prisma.settings.update({
    where: { id: 1 },
    data: {
      aiRolloutMode: modo,
      aiRolloutAllowlist: TEL,
      aiActivationAt: new Date(Date.now() - 60_000),
      aiAttendantEnabled: false,
    },
  });
}

async function desligar() {
  await prisma.settings.update({ where: { id: 1 }, data: { aiRolloutMode: "OFF" } });
}

/**
 * Provedor falso. Só é chamado quando o roteador entrega a posse ao agente novo — que é
 * exatamente o contrato que o wiring futuro terá de respeitar.
 */
function criarProvedorFalso() {
  let chamadas = 0;
  return {
    get chamadas() {
      return chamadas;
    },
    async atender() {
      const r = await decidirDonoDaResposta({
        telefone: TEL,
        mensagemEm: DEPOIS_DA_MARCA(),
        conversaEntregueAHumano: false,
      });
      if (r.dono === "NEW_AGENT") chamadas += 1;
      return r;
    },
  };
}

describe("G0.5 §10 — a chave vira na chamada seguinte, no mesmo processo", () => {
  it("LIGADO: o agente novo recebe a posse", async () => {
    await ligar("TEST_ALLOWLIST");
    const r = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: DEPOIS_DA_MARCA(),
      conversaEntregueAHumano: false,
    });
    expect(r.dono).toBe("NEW_AGENT");
  });

  it("DESLIGADO: a MESMA instância de módulo decide diferente, sem restart", async () => {
    await ligar("TEST_ALLOWLIST");
    const antes = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: DEPOIS_DA_MARCA(),
      conversaEntregueAHumano: false,
    });
    expect(antes.dono).toBe("NEW_AGENT");

    await desligar();

    const depois = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: DEPOIS_DA_MARCA(),
      conversaEntregueAHumano: false,
    });
    expect(depois.dono, "OFF no banco tem de valer na próxima mensagem").not.toBe("NEW_AGENT");
  });

  it("liga e desliga 5 vezes seguidas sem nenhum valor grudar", async () => {
    const observado: string[] = [];
    for (let i = 0; i < 5; i++) {
      await ligar("TEST_ALLOWLIST");
      observado.push(
        (
          await decidirDonoDaResposta({
            telefone: TEL,
            mensagemEm: DEPOIS_DA_MARCA(),
            conversaEntregueAHumano: false,
          })
        ).dono,
      );
      await desligar();
      observado.push(
        (
          await decidirDonoDaResposta({
            telefone: TEL,
            mensagemEm: DEPOIS_DA_MARCA(),
            conversaEntregueAHumano: false,
          })
        ).dono,
      );
    }
    expect(observado).toEqual([
      "NEW_AGENT", "NONE",
      "NEW_AGENT", "NONE",
      "NEW_AGENT", "NONE",
      "NEW_AGENT", "NONE",
      "NEW_AGENT", "NONE",
    ]);
  });
});

describe("G0.5 §11 — com a chave em OFF, chamadas ao provedor = 0", () => {
  it("20 mensagens consecutivas com OFF não produzem UMA chamada", async () => {
    await desligar();
    const p = criarProvedorFalso();
    for (let i = 0; i < 20; i++) await p.atender();
    expect(p.chamadas).toBe(0);
  });

  it("o contador prova que não é vacuidade: ligado, as 20 chamam", async () => {
    await ligar("TEST_ALLOWLIST");
    const p = criarProvedorFalso();
    for (let i = 0; i < 20; i++) await p.atender();
    expect(p.chamadas).toBe(20);
  });

  it("desligar no MEIO do fluxo corta na hora", async () => {
    await ligar("TEST_ALLOWLIST");
    const p = criarProvedorFalso();
    for (let i = 0; i < 10; i++) await p.atender();
    expect(p.chamadas).toBe(10);

    await desligar();
    for (let i = 0; i < 10; i++) await p.atender();
    expect(p.chamadas, "nenhuma chamada depois do OFF").toBe(10);
  });

  it("modo inválido gravado no banco também é OFF (fail-closed, não erro)", async () => {
    await prisma.settings.update({
      where: { id: 1 },
      data: { aiRolloutMode: "LOW_RISK_AUTOO" },
    });
    const p = criarProvedorFalso();
    for (let i = 0; i < 5; i++) await p.atender();
    expect(p.chamadas).toBe(0);
  });
});

describe("G0.5 §10 — prova estática: não há cache no caminho de leitura", () => {
  const RAIZ = path.resolve(__dirname, "../..");
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  /**
   * Comentário que FALA de cache não é cache — e os módulos aqui falam bastante, porque
   * a ausência de cache é o contrato que eles documentam. Varrer o texto cru acusaria
   * justamente quem explicou a regra. A varredura é no código.
   */
  const semComentarios = (txt: string) =>
    txt.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  const CAMINHO_DE_LEITURA = [
    "src/server/ai/inbound-router.service.ts",
    "src/server/ai/rollout.service.ts",
    "src/lib/prisma.ts",
  ];

  const PRIMITIVAS = [
    /unstable_cache/,
    /\brevalidate\b/,
    /\bcache\s*\(/,
    /react\s*\.\s*cache/,
    /\bmemoize\b/,
    /\$extends/,
    /\$use\s*\(/,
    /setTimeout\s*\(\s*\(\)\s*=>\s*\{?\s*\w*\s*=\s*null/,
  ];

  it("nenhuma primitiva de cache nos módulos que leem Settings", () => {
    for (const arquivo of CAMINHO_DE_LEITURA) {
      const txt = semComentarios(ler(arquivo));
      for (const re of PRIMITIVAS) {
        expect(re.test(txt), `${arquivo} passou a usar ${re}`).toBe(false);
      }
    }
  });

  it("nenhum estado de módulo guardando Settings entre chamadas", () => {
    const txt = ler("src/server/ai/inbound-router.service.ts");
    const topo = txt.split("\n").filter((l) => /^(let|var)\s/.test(l));
    expect(topo, "variável mutável no topo do módulo é onde um cache nasceria").toEqual([]);
  });

  it("Settings é lido DENTRO da função, a cada mensagem", () => {
    const txt = ler("src/server/ai/inbound-router.service.ts");
    const corpo = txt.slice(txt.indexOf("export async function decidirDonoDaResposta"));
    expect(corpo).toMatch(/prisma\.settings\.findUnique/);
  });

  it("a rota do webhook é force-dynamic (não é cacheada pelo Next)", () => {
    const txt = ler("src/app/api/public/whatsapp-webhook/route.ts");
    expect(txt).toMatch(/export const dynamic\s*=\s*["']force-dynamic["']/);
  });
});
