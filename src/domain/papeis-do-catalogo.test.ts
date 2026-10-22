import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  PAPEIS_DO_CATALOGO,
  TELAS_DO_CATALOGO,
  TELAS_DO_CATALOGO_SO_ADMIN,
} from "./papeis-do-catalogo";
import { filterNav } from "@/components/layout/nav-config";

const RAIZ = path.resolve(__dirname, "../..");
const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
const SEM_FISCAL = { fiscal: false };

/**
 * CATÁLOGO LIBERADO PARA O OPERADOR (decisão do Bruno em 22/10/2026: ver E editar).
 *
 * Liberar acesso é onde as camadas mais escorregam, e o modo de falhar é sempre o mesmo:
 * uma camada diz "pode" e a outra diz "não". Em 02/10 isso virou tela de erro na cozinha
 * (menu mostrava `/cozinha/receitas`, a página negava). Aqui são TRÊS camadas que precisam
 * contar a mesma história — menu, rota e ação — e os testes amarram as três à MESMA
 * constante, não a uma lista repetida em cada arquivo.
 */
describe("menu, rota e ação contam a mesma história", () => {
  const visiveis = (papel: "ADMIN" | "OPERADOR") =>
    filterNav(papel, SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));

  it("o operador vê as três telas de catálogo no menu", () => {
    const hrefs = visiveis("OPERADOR");
    for (const tela of TELAS_DO_CATALOGO) expect(hrefs, tela).toContain(tela);
  });

  it("o admin continua vendo tudo que via", () => {
    const hrefs = visiveis("ADMIN");
    for (const tela of [...TELAS_DO_CATALOGO, ...TELAS_DO_CATALOGO_SO_ADMIN]) {
      expect(hrefs, tela).toContain(tela);
    }
  });

  it("a rota do operador libera exatamente as telas que o menu promete", () => {
    const mw = ler("src/middleware.ts");
    expect(mw).toMatch(/\.\.\.TELAS_DO_CATALOGO/);
    // A lista vem do domínio: menu e rota não podem divergir por cópia desatualizada.
    expect(mw).toMatch(/from "@\/domain\/papeis-do-catalogo"/);
  });

  it("toda ação de escrita do catálogo consulta a MESMA constante", () => {
    for (const f of [
      "src/server/actions/products.ts",
      "src/server/actions/combos.ts",
      "src/server/actions/recipes.ts",
      "src/server/actions/combo-addons.ts",
    ]) {
      const src = ler(f);
      const gates = [...src.matchAll(/requireRole\(([^)]*)\)/g)].map((m) => m[1].trim());
      expect(gates.length, `${f} sem gate nenhum`).toBeGreaterThan(0);
      for (const g of gates) {
        expect(g, `${f}: gate decidindo por conta própria`).toBe("PAPEIS_DO_CATALOGO");
      }
    }
  });
});

/**
 * O QUE **NÃO** FOI LIBERADO — e precisa continuar assim.
 *
 * A allowlist de rota é por PREFIXO: soltar `/produtos` solta junto tudo que vem embaixo.
 * Sem a exceção, `/produtos/exigem-receita` ficaria alcançável e a página, que segue ADMIN,
 * responderia com TELA DE ERRO em vez de barrar — exatamente o defeito de 02/10.
 */
describe("o que ficou de fora continua de fora", () => {
  it('"Quem exige receita" não aparece no menu do operador', () => {
    expect(filterNav("OPERADOR", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href)))
      .not.toContain("/produtos/exigem-receita");
  });

  it("a rota barra a exceção ANTES de olhar a liberação por prefixo", () => {
    const mw = ler("src/middleware.ts");
    const fn = mw.slice(mw.indexOf("function isOperatorAllowed"));
    const corpo = fn.slice(0, fn.indexOf("}") + 1);
    // A exceção tem de vir primeiro; se vier depois, o prefixo /produtos já terá liberado.
    expect(corpo.indexOf("TELAS_DO_CATALOGO_SO_ADMIN")).toBeGreaterThan(-1);
    expect(corpo.indexOf("TELAS_DO_CATALOGO_SO_ADMIN"))
      .toBeLessThan(corpo.indexOf("OPERATOR_ALLOWED_PREFIXES"));
  });

  it("a ação de marcar quem exige receita segue ADMIN", () => {
    const a = ler("src/server/actions/cozinha.ts");
    const marcar = a.slice(a.indexOf("marcarExigeReceitaAction"));
    expect(marcar.slice(0, 400)).toMatch(/requireRole\("ADMIN"\)/);
  });

  it("a página de quem exige receita segue ADMIN", () => {
    expect(ler("src/app/(app)/produtos/exigem-receita/page.tsx")).toMatch(/requireRole\("ADMIN"\)/);
  });

  /**
   * Mexer no custo de um ingrediente dispara a cascata de recálculo por todas as fichas,
   * produtos e combos. Não foi pedido, e é o vizinho mais fácil de liberar sem querer.
   */
  it("ingredientes NÃO foram liberados de carona", () => {
    expect(filterNav("OPERADOR", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href)))
      .not.toContain("/ingredientes");
    const mw = ler("src/middleware.ts");
    const bloco = mw.slice(
      mw.indexOf("OPERATOR_ALLOWED_PREFIXES"),
      mw.indexOf("]", mw.indexOf("OPERATOR_ALLOWED_PREFIXES")),
    );
    expect(bloco).not.toContain('"/ingredientes"');
  });

  it("a cozinha não ganhou catálogo junto", () => {
    expect(filterNav("COZINHA", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href)).sort())
      .toEqual(["/cozinha", "/cozinha/receitas"]);
  });
});

describe("a constante diz o que promete", () => {
  it("é admin e operador, nessa ordem, e nada mais", () => {
    expect([...PAPEIS_DO_CATALOGO]).toEqual(["ADMIN", "OPERADOR"]);
  });

  it("a cozinha nunca entra aqui", () => {
    expect(PAPEIS_DO_CATALOGO).not.toContain("COZINHA");
  });
});
