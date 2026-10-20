import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { saleProgressUpdateSchema } from "./sale.schema";

/**
 * BUG DE 04/10/2026 — três pedidos perderam o horário de entrega no mesmo minuto, em pleno
 * serviço (#360 Val, #361 Luciano, #362 Amanda).
 *
 * O diagnóstico inicial culpou a tela da venda, que mandava a estimativa junto do clique de
 * status. Isso era verdade, mas era metade: o SCHEMA dobrava "não informado" e "apagar" no
 * mesmo `null`, então QUALQUER tela que mandasse só `{ progress }` — o painel da cozinha faz
 * exatamente isso — também apagava. O serviço grava quando o valor `!== undefined`, e depois
 * do schema nunca era undefined.
 *
 * Por que isso é grave e silencioso: sem estimativa, o pedido cai no padrão de 30 min e a
 * fila da cozinha passa a ser ordenada por uma hora que ninguém combinou com o cliente.
 * Ninguém percebe até o cliente chegar.
 */
describe("mudar etapa não pode apagar o horário de entrega", () => {
  const parse = (raw: unknown) => saleProgressUpdateSchema.parse(raw);

  it("só a etapa: o horário NÃO é tocado", () => {
    // `undefined` é o que faz o serviço não escrever o campo.
    expect(parse({ progress: "PREPARANDO" }).estimateMinutes).toBeUndefined();
  });

  it("chave presente mas undefined também não toca", () => {
    expect(parse({ progress: "PRONTO", estimateMinutes: undefined }).estimateMinutes).toBeUndefined();
  });

  it("vazio significa APAGAR — o operador limpou o campo de propósito", () => {
    expect(parse({ progress: "PRONTO", estimateMinutes: "" }).estimateMinutes).toBeNull();
    expect(parse({ progress: "PRONTO", estimateMinutes: null }).estimateMinutes).toBeNull();
  });

  it("número grava", () => {
    expect(parse({ progress: "PRONTO", estimateMinutes: "45" }).estimateMinutes).toBe(45);
    expect(parse({ progress: "PRONTO", estimateMinutes: 45 }).estimateMinutes).toBe(45);
    expect(parse({ progress: "PRONTO", estimateMinutes: 45.9 }).estimateMinutes).toBe(45);
  });

  it("lixo vira apagar, não vira NaN no banco", () => {
    for (const v of ["abc", "-5", -5]) {
      expect(parse({ progress: "PRONTO", estimateMinutes: v }).estimateMinutes, String(v)).toBeNull();
    }
  });

  it("zero é valor válido, não é ausência", () => {
    expect(parse({ progress: "PRONTO", estimateMinutes: 0 }).estimateMinutes).toBe(0);
  });
});

/**
 * A tela da venda não pode voltar a mandar a estimativa junto do clique: o valor que ela
 * tem é o que estava na tela quando carregou, e tela velha apagaria horário novo.
 */
describe("as telas que mudam etapa", () => {
  const ler = (p: string) =>
    fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

  it("a tela da venda manda só a etapa ao avançar", () => {
    const src = ler("src/components/sales/SaleProgressBar.tsx");
    const update = src.slice(src.indexOf("function update("), src.indexOf("function saveEstimate("));
    expect(update).toMatch(/setSaleProgressAction\(saleId, \{ progress \}\)/);
    expect(update).not.toMatch(/estimateMinutes/);
  });

  it("salvar estimativa continua sendo um gesto separado e explícito", () => {
    const src = ler("src/components/sales/SaleProgressBar.tsx");
    const salvar = src.slice(src.indexOf("function saveEstimate("));
    expect(salvar).toMatch(/estimateMinutes: estimate \|\| null/);
  });

  it("o painel da cozinha segue mandando só a etapa", () => {
    expect(ler("src/components/kds/KdsBoard.tsx")).toMatch(/\{ progress: order\.nextProgress \}/);
  });
});
