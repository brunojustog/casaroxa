/**
 * Taxonomia comercial (Fase E / E-B — docs 107 e 110) — helpers PUROS, zero Prisma, zero string-matching por nome.
 *
 * Família é ESTRUTURAL (enum ProductCategory + Combo) — ver FAMILY_OF_CATEGORY em public-commerce.ts.
 * Subcategoria é texto livre normalizado no admin e só AGRUPA a vitrine dentro da família.
 *
 * Política de normalização (E-B §4 — "não fuzzy"):
 *   1. `normalizeSubcategory`: trim + espaços internos colapsados; vazio → null. É o que vai para o banco.
 *   2. `subcategoryKey`: chave de IGUALDADE = normalizado em minúsculas pt-BR. "Carvão", "carvão", "CARVÃO",
 *      "Carvão " são a MESMA subcategoria (erro trivial de entrada). Acentos NÃO são removidos ("Carvao" ≠ "Carvão"):
 *      isso já seria correção de grafia, não normalização.
 *   3. `canonicalSubcategory`: ao GRAVAR, se já existe uma grafia cadastrada com a mesma chave, reutiliza-a
 *      (primeira grafia vence) — assim o banco converge para uma grafia por subcategoria sem tabela nova.
 *   4. Agrupamento na vitrine usa a chave; o rótulo é a primeira grafia encontrada.
 */

/** Rótulo do grupo sem subcategoria (vai por último). */
export const SUBCATEGORY_OTHERS_LABEL = "Outros";

/** Normalização canônica de subcategoria (mesma regra do schema: trim + espaços colapsados, vazio → null). */
export function normalizeSubcategory(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/\s+/g, " ").trim();
  return v.length > 0 ? v : null;
}

/** Chave de igualdade (case-insensitive pt-BR) de uma subcategoria normalizada; null quando vazia. */
export function subcategoryKey(raw: string | null | undefined): string | null {
  const v = normalizeSubcategory(raw);
  return v === null ? null : v.toLocaleLowerCase("pt-BR");
}

/**
 * Grafia canônica para gravação: reutiliza a grafia já existente com a mesma chave (se houver);
 * senão devolve o valor normalizado como digitado. Puro — o serviço passa as grafias existentes.
 */
export function canonicalSubcategory(raw: string | null | undefined, existing: readonly string[]): string | null {
  const v = normalizeSubcategory(raw);
  if (v === null) return null;
  const key = v.toLocaleLowerCase("pt-BR");
  for (const e of existing) {
    const en = normalizeSubcategory(e);
    if (en !== null && en.toLocaleLowerCase("pt-BR") === key) return en;
  }
  return v;
}

/** Dedup de uma lista de grafias pela chave (primeira vence), ordenada pt-BR — para datalist/filtros. */
export function distinctSubcategories(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of values) {
    const v = normalizeSubcategory(raw);
    if (v === null) continue;
    const k = v.toLocaleLowerCase("pt-BR");
    if (!seen.has(k)) seen.set(k, v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export interface SubcategoryGroup<T> {
  /** null = sem subcategoria ("Outros"). Quando nomeado, é a grafia canônica (primeira encontrada). */
  subcategory: string | null;
  label: string;
  items: T[];
}

/**
 * Agrupa itens por subcategoria (pela CHAVE): grupos nomeados em ordem alfabética pt-BR, e "Outros" (null) por
 * último. Se NENHUM item tem subcategoria, retorna um único grupo null — a UI renderiza plano
 * (sem sub-headers), evitando um "Outros" solitário.
 */
export function groupBySubcategory<T extends { subcategory: string | null }>(
  items: readonly T[],
): SubcategoryGroup<T>[] {
  const named = new Map<string, { label: string; items: T[] }>();
  const others: T[] = [];
  for (const it of items) {
    const label = normalizeSubcategory(it.subcategory);
    if (label === null) {
      others.push(it);
      continue;
    }
    const key = label.toLocaleLowerCase("pt-BR");
    const g = named.get(key);
    if (g) g.items.push(it);
    else named.set(key, { label, items: [it] });
  }
  const groups: SubcategoryGroup<T>[] = [...named.values()]
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
    .map((g) => ({ subcategory: g.label, label: g.label, items: g.items }));
  if (others.length > 0) groups.push({ subcategory: null, label: SUBCATEGORY_OTHERS_LABEL, items: others });
  return groups;
}

/** true quando vale a pena mostrar sub-headers (há pelo menos uma subcategoria nomeada). */
export function hasNamedSubcategories<T extends { subcategory: string | null }>(items: readonly T[]): boolean {
  return items.some((it) => normalizeSubcategory(it.subcategory) !== null);
}

/**
 * Filtro de subcategoria só é útil com ≥ 2 opções distintas (E-B §20): com uma única subcategoria, "[Todos] [Carvão]"
 * não ajuda ninguém. Devolve as opções (grafia canônica, pt-BR) ou [] quando o filtro não deve aparecer.
 */
export function subcategoryFilterOptions<T extends { subcategory: string | null }>(items: readonly T[]): string[] {
  const opts = distinctSubcategories(items.map((it) => it.subcategory));
  return opts.length >= 2 ? opts : [];
}

/** Acima deste número de opções, a UI troca chips por um select compacto (mobile, E-B §21). */
export const SUBCATEGORY_CHIPS_MAX = 5;

/** Pluralização canônica pt-BR para contagem de itens (copy pública): 0 itens · 1 item · 2 itens. */
export function pluralizeItens(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  return n === 1 ? "1 item disponível" : `${n} itens disponíveis`;
}
