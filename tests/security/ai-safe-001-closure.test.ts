import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  elegibilidadeDoLegado,
  legadoPodeResponder,
  lerTelefonesDeTeste,
} from "@/domain/legacy-eligibility";

/**
 * AI-SAFE-001 — FECHADO na G0.6, com autorização explícita do Bruno.
 *
 * O defeito, vivo em produção desde que o atendente existe:
 *
 *     if (testPhones.length > 0 && !testPhones.some(...)) return;
 *
 * Apagar os números do campo — o gesto natural de "desligar o modo teste" — fazia a
 * condição inteira virar falsa e liberava a IA para TODOS os clientes. O sinal estava
 * invertido: a lista vazia significava "sem restrição" em vez de "sem ninguém".
 *
 * Este arquivo é a regressão que impede o defeito de voltar. Ele não existia antes: o
 * finding estava documentado e nunca testado, que é a forma mais silenciosa de uma falha
 * conhecida sobreviver.
 */

const TEL = "5514996632710";
const OUTRO = "5514991234567";

describe("AI-SAFE-001 §4 — as cinco fixturas obrigatórias", () => {
  it("desligado + qualquer coisa → false", () => {
    for (const telefonesDeTeste of [null, "", TEL, OUTRO, "lixo", 42, {}, []]) {
      expect(
        legadoPodeResponder({ habilitado: false, telefonesDeTeste, telefone: TEL }),
        `lista ${JSON.stringify(telefonesDeTeste)}`,
      ).toBe(false);
    }
  });

  it("habilitado + lista VAZIA → false  ← esta é a correção", () => {
    for (const telefonesDeTeste of [null, undefined, "", "   ", ",", ";;;", ", ; "]) {
      const r = elegibilidadeDoLegado({ habilitado: true, telefonesDeTeste, telefone: TEL });
      expect(r, `lista ${JSON.stringify(telefonesDeTeste)}`).toBe("LISTA_VAZIA");
      expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste, telefone: TEL })).toBe(false);
    }
  });

  it("habilitado + telefone que casa → true", () => {
    expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste: TEL, telefone: TEL })).toBe(true);
  });

  it("habilitado + telefone que não casa → false", () => {
    expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste: TEL, telefone: OUTRO })).toBe(false);
  });

  it("habilitado + lista MALFORMADA → false", () => {
    for (const telefonesDeTeste of ["abc", "123", "9", "abc;def", "12345", 42, {}, [], true]) {
      expect(
        legadoPodeResponder({ habilitado: true, telefonesDeTeste, telefone: TEL }),
        `lista ${JSON.stringify(telefonesDeTeste)}`,
      ).toBe(false);
    }
  });
});

describe("AI-SAFE-001 — o casamento de telefone estabelecido foi PRESERVADO (§4)", () => {
  it("lista com vários números, separadores variados", () => {
    for (const lista of [`${OUTRO},${TEL}`, `${OUTRO}; ${TEL}`, `${OUTRO} ${TEL}`, `${OUTRO}\n${TEL}`]) {
      expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste: lista, telefone: TEL })).toBe(true);
    }
  });

  it("com e sem DDI, nos dois sentidos", () => {
    expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste: "14996632710", telefone: TEL })).toBe(true);
    expect(legadoPodeResponder({ habilitado: true, telefonesDeTeste: TEL, telefone: "14996632710" })).toBe(true);
  });

  /**
   * ARMADILHA REAL, encontrada escrevendo este teste — e ela mudou de sinal com a correção.
   *
   * O parser quebra o campo em `[,;\s]+`, então um telefone digitado com ESPAÇO entre DDD e
   * número vira dois pedaços curtos e os dois são descartados. O campo parece preenchido e
   * a lista efetiva é VAZIA.
   *
   *   antes da G0.6:  lista vazia → responde a TODOS   (catástrofe silenciosa)
   *   depois:         lista vazia → responde a NINGUÉM (atendente mudo, silencioso igual)
   *
   * Nos dois casos o painel não avisava. Por isso a correção veio acompanhada do aviso na
   * tela do `/atendente`: campo com texto que não produz nenhum número válido agora é
   * mostrado como tal, em vez de deixar o Bruno descobrir pelo silêncio.
   *
   * Produção hoje tem `5514996632710` — dígitos puros, 1 número válido. Verificado por
   * consulta read-only antes de afirmar diff 0.
   */
  it("ARMADILHA: espaço entre DDD e número descarta o telefone inteiro", () => {
    expect(lerTelefonesDeTeste("(14) 99663-2710"), "vira '14' e '996632710', ambos curtos").toEqual([]);
    expect(
      legadoPodeResponder({ habilitado: true, telefonesDeTeste: "(14) 99663-2710", telefone: TEL }),
      "campo preenchido, lista efetiva vazia → ninguém",
    ).toBe(false);
  });

  it("sem espaço interno, a formatação humana funciona", () => {
    expect(
      legadoPodeResponder({ habilitado: true, telefonesDeTeste: "(14)99663-2710", telefone: TEL }),
    ).toBe(true);
  });

  it("a configuração REAL de produção continua elegível (§2, diff 0)", () => {
    expect(
      legadoPodeResponder({ habilitado: true, telefonesDeTeste: "5514996632710", telefone: TEL }),
    ).toBe(true);
  });

  /**
   * G0.8-PRE §B — ESTE TESTE MUDOU DE LADO, e isso é o registro da dívida sendo paga.
   *
   * Até a G0.7 ele afirmava a fraqueza: "sufixo casa — herdado, não introduzido aqui".
   * Era honesto (documentava em vez de esconder) e era inaceitável como portão de alcance:
   * um número curto na lista pegaria qualquer telefone terminado nele.
   *
   * Agora afirma o contrário. A dívida `PHONE-ELIGIBILITY-HARDENING` está fechada.
   */
  it("§B sufixo compartilhado NÃO casa mais", () => {
    expect(
      legadoPodeResponder({ habilitado: true, telefonesDeTeste: "5514996632710", telefone: "996632710" }),
      "numero parcial casava por endsWith ate a G0.7",
    ).toBe(false);
  });
});

describe("AI-SAFE-001 — o fail-open não existe mais no código", () => {
  const RAIZ = path.resolve(__dirname, "../..");
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
  const semComentarios = (txt: string) =>
    txt.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  /** Todo arquivo que produção serve. O padrão não pode reaparecer em nenhum. */
  const PRODUCAO = ["src/app", "src/server", "src/components", "src/lib", "src/domain"];

  function arquivos(dir: string): string[] {
    const abs = path.join(RAIZ, dir);
    if (!fs.existsSync(abs)) return [];
    const fora: string[] = [];
    const andar = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) andar(p);
        else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) fora.push(p);
      }
    };
    andar(abs);
    return fora;
  }

  it("o padrão `lista.length > 0 && !lista.some(...)` sumiu de produção", () => {
    const culpados: string[] = [];
    for (const f of PRODUCAO.flatMap(arquivos)) {
      const txt = semComentarios(fs.readFileSync(f, "utf8"));
      // A assinatura do fail-open: exigir lista não-vazia ANTES de negar o casamento.
      if (/\w+\.length\s*>\s*0\s*&&\s*!\s*\w+\.some\s*\(/.test(txt)) {
        culpados.push(path.relative(RAIZ, f));
      }
    }
    expect(culpados, "o fail-open do AI-SAFE-001 voltou").toEqual([]);
  });

  it("a autoridade canônica devolve LISTA_VAZIA antes de qualquer casamento", () => {
    const src = semComentarios(ler("src/domain/legacy-eligibility.ts"));
    const iVazia = src.indexOf('return "LISTA_VAZIA"');
    const iCasa = src.indexOf(".some(");
    expect(iVazia).toBeGreaterThan(0);
    expect(iCasa).toBeGreaterThan(0);
    expect(iVazia, "a lista vazia tem de cortar ANTES de comparar telefone").toBeLessThan(iCasa);
  });

  it("o atendente não tem mais gate próprio de lista de teste", () => {
    const src = ler("src/server/ai/attendant.service.ts");
    expect(src).not.toContain("testPhones");
  });
});

describe("AI-SAFE-001 — `lerTelefonesDeTeste` descarta lixo, nunca vira curinga", () => {
  it("entradas não-string viram lista vazia", () => {
    for (const v of [null, undefined, 42, {}, [], true]) expect(lerTelefonesDeTeste(v)).toEqual([]);
  });

  it("números curtos demais são descartados", () => {
    expect(lerTelefonesDeTeste("123, 4567, 89")).toEqual([]);
  });

  it("o que sobra são só dígitos", () => {
    // Canônico: DDD + número, sem o DDI. Mesma saída de `lerAllowlist` do rollout novo.
    expect(lerTelefonesDeTeste("(14)99663-2710 ; +5514991234567")).toEqual([
      "14996632710",
      "14991234567",
    ]);
  });

  it("separador é espaço, então espaço DENTRO do número o destrói (ver armadilha acima)", () => {
    expect(lerTelefonesDeTeste("55 14 99663 2710")).toEqual([]);
  });
});

/**
 * G0.8-PRE §B3 — fixtures adversariais do casamento de telefone.
 *
 * O portão de alcance é onde um casamento frouxo vira dano: ele decide QUEM recebe
 * mensagem. Cada caso abaixo é uma forma de alguém entrar na lista sem estar nela.
 */
describe("§B3 — casamento canônico de telefone, caso a caso", () => {
  const LISTA = "5514996632710"; // o número do Bruno, como está em produção

  const casa = (telefone: string) =>
    legadoPodeResponder({ habilitado: true, telefonesDeTeste: LISTA, telefone });

  it("número canônico exato → CASA", () => {
    expect(casa("5514996632710")).toBe(true);
    expect(casa("14996632710")).toBe(true);
  });

  it("número formatado → CASA (o parser normaliza antes de comparar)", () => {
    expect(casa("+55 (14) 99663-2710".replace(/\s/g, ""))).toBe(true);
    expect(casa("(14)99663-2710")).toBe(true);
  });

  it("variante do nono dígito → CASA (tolerância CONTROLADA, mesmo DDD)", () => {
    expect(casa("1496632710"), "14 9663-2710 é a mesma linha sem o nono").toBe(true);
  });

  it("sufixo compartilhado → NÃO CASA", () => {
    expect(casa("5511996632710"), "outro DDD, mesmo final").toBe(false);
    expect(casa("996632710"), "só o final").toBe(false);
    expect(casa("6632710")).toBe(false);
  });

  it("número parcial → NÃO CASA", () => {
    expect(casa("551499663")).toBe(false);
    expect(casa("2710")).toBe(false);
  });

  it("outro DDD com o mesmo final → NÃO CASA", () => {
    for (const ddd of ["11", "21", "31", "47", "85"]) {
      expect(casa(`55${ddd}996632710`), `DDD ${ddd}`).toBe(false);
    }
  });

  it("vazio e lixo → NÃO CASA", () => {
    for (const t of ["", "   ", "abc", "0", "00000000000"]) {
      expect(casa(t), JSON.stringify(t)).toBe(false);
    }
  });

  it("a lista com número CURTO não vira curinga", () => {
    // "9999" não é telefone válido: é descartado, a lista fica vazia, e lista vazia é
    // NINGUÉM desde a G0.6. Antes, este era o caminho para atingir a base inteira.
    for (const telefone of ["5514999999999", "5511988889999", "5514996632710"]) {
      expect(
        legadoPodeResponder({ habilitado: true, telefonesDeTeste: "9999", telefone }),
      ).toBe(false);
    }
  });

  it("o número REAL de produção continua elegível (§B2, diff 0)", () => {
    expect(casa("5514996632710")).toBe(true);
  });
});
