import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { lerAllowlist, mesmoTelefone, decidir } from "@/domain/ai-rollout";

/**
 * AI-SAFE-001 — a propriedade sobreviveu ao desaparecimento do defeito.
 *
 * O finding original era do atendente legado:
 *
 *     if (testPhones.length > 0 && !testPhones.some(...)) return;
 *
 * Lista vazia fazia a condição inteira virar falsa e a IA respondia TODO MUNDO. Apagar os
 * números — o gesto natural de "desligar o modo teste" — era o gesto que abria a base
 * inteira. Foi fechado na G0.6 e, na G0.8, o gate inteiro deixou de existir: o atendente
 * legado foi APOSENTADO junto com a Anthropic.
 *
 * ESTE ARQUIVO SUBSTITUI `ai-safe-001-closure.test.ts`, e a troca é deliberada.
 *
 * Um teste que apontava para código removido passaria por vacuidade — verde sem medir
 * nada. Só que a PROPRIEDADE continua importando, e agora num lugar mais perigoso: a
 * allowlist do agente novo é o que decide quem recebe mensagem quando o rollout ligar.
 *
 * Então o alvo mudou para a autoridade VIVA (`src/domain/ai-rollout.ts`), que é a mesma
 * que o roteador consulta. O defeito histórico não pode renascer ali.
 */

const TEL = "5514996632710";

describe("AI-SAFE-001 — lista vazia é NINGUÉM, nunca todos", () => {
  it("allowlist vazia, ausente ou só lixo → nenhum destinatário", () => {
    for (const bruto of [null, undefined, "", "   ", ",,;", "abc", "123", 42, {}, []]) {
      expect(lerAllowlist(bruto), `allowlist ${JSON.stringify(bruto)}`).toEqual([]);
    }
  });

  it("e `decidir` recusa quando a lista está vazia — não libera geral", () => {
    for (const allowlist of [null, "", "   ", "abc"]) {
      const d = decidir({
        modo: "TEST_ALLOWLIST",
        allowlist,
        telefone: TEL,
        mensagemEm: new Date("2026-09-24T12:00:00Z"),
        ativadoEm: new Date("2026-09-24T11:00:00Z"),
      });
      expect(d.entregar, `allowlist ${JSON.stringify(allowlist)}`).toBe(false);
      expect(d.motivo).toMatch(/allowlist vazia/i);
    }
  });

  it("o padrão do defeito não existe mais em produção", () => {
    const RAIZ = path.resolve(__dirname, "../..");
    const dirs = ["src/app", "src/server", "src/components", "src/lib", "src/domain", "src/ai"];
    const culpados: string[] = [];
    const andar = (d: string) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) andar(p);
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          const txt = fs
            .readFileSync(p, "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/^\s*\/\/.*$/gm, "");
          // A assinatura do fail-open: exigir lista não-vazia ANTES de negar o casamento.
          if (/\w+\.length\s*>\s*0\s*&&\s*!\s*\w+\.some\s*\(/.test(txt)) culpados.push(p);
        }
      }
    };
    for (const d of dirs) andar(path.join(RAIZ, d));
    expect(culpados, "o fail-open do AI-SAFE-001 voltou").toEqual([]);
  });
});

/**
 * PHONE-ELIGIBILITY-HARDENING (dívida da G0.7, fechada na G0.8-PRE) — a mesma autoridade
 * segue valendo depois da aposentadoria do legado, e por um motivo mais forte: agora é ela,
 * sozinha, que decide quem o agente novo pode atingir.
 */
describe("AI-SAFE-001 — casamento canônico, nunca sufixo arbitrário", () => {
  const casa = (telefone: string, lista = TEL) =>
    lerAllowlist(lista).some((p) => mesmoTelefone(p, telefone));

  it("número canônico exato → CASA", () => {
    expect(casa("5514996632710")).toBe(true);
    expect(casa("14996632710")).toBe(true);
  });

  it("formatado → CASA", () => {
    expect(casa("(14)99663-2710")).toBe(true);
  });

  it("variante do nono dígito → CASA (tolerância controlada, mesmo DDD)", () => {
    expect(casa("1496632710")).toBe(true);
  });

  it("sufixo compartilhado, parcial e outro DDD → NÃO CASA", () => {
    expect(casa("996632710")).toBe(false);
    expect(casa("6632710")).toBe(false);
    expect(casa("551499663")).toBe(false);
    for (const ddd of ["11", "21", "31", "47", "85"]) {
      expect(casa(`55${ddd}996632710`), `DDD ${ddd}`).toBe(false);
    }
  });

  it("vazio e lixo → NÃO CASA", () => {
    for (const t of ["", "   ", "abc", "0", "00000000000"]) expect(casa(t), JSON.stringify(t)).toBe(false);
  });

  it("número CURTO na lista não vira curinga", () => {
    for (const telefone of ["5514999999999", "5511988889999", TEL]) {
      expect(casa(telefone, "9999"), telefone).toBe(false);
    }
  });
});
