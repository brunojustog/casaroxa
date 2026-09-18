/**
 * Os funis guiados que existem hoje, em TypeScript (SLICE A do UX-RC1).
 *
 * Para publicar uma terceira família (ex.: Coxa e Sobrecoxa) basta uma config
 * nova aqui + a página que carrega os produtos: o motor (`BuilderShell`) não muda.
 */

import type { BuilderConfig } from "./builder-config";

/** `/encomenda/combos` — carne + 4 acompanhamentos, preço fechado de combo. */
export const COMBO_BUILDER: BuilderConfig = {
  id: "combo",
  titulo: "Monte seu combo",
  storageVersion: 2,
  passos: [
    { id: "inicio", kind: "vitrine" },
    { id: "carne", kind: "escolha" },
    { id: "arroz", kind: "escolha" },
    { id: "mandioca", kind: "escolha" },
    { id: "farofa", kind: "escolha" },
    { id: "maionese", kind: "escolha" },
    { id: "revisao", kind: "revisao" },
    { id: "adicionado", kind: "resumo" },
    { id: "data", kind: "agenda" },
    { id: "dados", kind: "dados" },
  ],
};

/** `/encomenda/marmitas` — mistura + 4 acompanhamentos (quero/sem), preço fechado. */
export const MARMITA_BUILDER: BuilderConfig = {
  id: "marmita",
  titulo: "Monte a sua marmita",
  storageVersion: 1,
  passos: [
    { id: "mistura", kind: "escolha" },
    { id: "arroz", kind: "escolha" },
    { id: "maionese", kind: "escolha" },
    { id: "mandioca", kind: "escolha" },
    { id: "farofa", kind: "escolha" },
    { id: "revisao", kind: "revisao" },
    { id: "adicionada", kind: "resumo" },
    { id: "data", kind: "agenda" },
    { id: "dados", kind: "dados" },
  ],
};
