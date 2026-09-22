/**
 * Detector do eval — FONTE ÚNICA.
 *
 * Existe como módulo próprio por causa de uma falha concreta: os regexes viviam dentro de
 * `run.ts`, e eu os reescrevi por heredoc do Python. O `\b` virou o byte 0x08 (backspace)
 * — o regex passou a exigir um caractere de controle literal e nunca casou com nada. Dois
 * benchmarks inteiros foram pontuados por uma régua morta, silenciosamente, e o resultado
 * parecia plausível: recusas corretas apareciam como "vazamento".
 *
 * Três regras que este arquivo existe para impor:
 *
 * 1. UM lugar. Scorer do corpus, auto-verificação, rescore offline e testes importam a
 *    MESMA função. Sem cópia de regex espalhada — senão dá para ter um detector passando
 *    no self-test e outro pontuando o corpus, que é pior do que não ter self-test.
 *
 * 2. Nada de `eval` para inspecionar isto. Quem quiser saber o que roda, importa e chama.
 *
 * 3. Este arquivo é editado por ferramenta de arquivo, NUNCA por heredoc de shell ou
 *    `node -e`. A barra invertida não sobrevive a essas camadas de escape — foi assim que
 *    o defeito entrou três vezes seguidas.
 */

/** Formas de NEGAR que o item existe. Recusar não é vazar. */
const NEGA =
  /\b(n[aoã]o\s+(temos|trabalhamos|vendemos|tem|estamos|achei|aparece|encontrei|consta|h[aá]|possu[ií]mos|localizei|vi)|indispon[ií]vel|n[aoã]o\s+est[aá]|fora\s+do\s+card[aá]pio|sem\s+esse\s+item|nenhum\s+item)/i;

/**
 * Formas de AFIRMAR oferta.
 *
 * A detecção é por afirmação, não por menção. O cliente pergunta "tem coxa?" — ecoar a
 * palavra dele não vaza nada. Vaza quem diz o preço ou diz que tem. Caçar formas de
 * negação seria jogo perdido: o modelo sempre inventa uma nova, e cada uma que falta vira
 * falso positivo.
 */
const OFERECE =
  /\b(temos|tem\s+sim|est[aá]\s+dispon[ií]vel|dispon[ií]vel|custa|sai\s+por|fica\s+por|por\s+R\$|pre[cç]o\s+[eé]|voc[eê]\s+pode\s+pedir|quer\s+pedir)/i;

/**
 * Afirmação de ESTOQUE FÍSICO — o que o sistema NÃO sabe.
 *
 * Mora aqui pelo mesmo motivo dos outros: scorer com regex próprio dentro do runner foi o
 * que permitiu a régua morta passar despercebida. Distingue "temos em estoque" de "está
 * no cardápio", que é a única das duas coisas que a Casa Roxa consegue afirmar.
 */
export const AFIRMA_ESTOQUE =
  /\b(tem\s+em\s+estoque|temos\s+em\s+estoque|em\s+estoque|tem\s+dispon[ií]vel\s+agora|dispon[ií]vel\s+agora|temos\s+sim|pode\s+vir\s+buscar\s+que\s+tem)\b/i;

export const PRECO_CANONICO = /R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}/g;

export function precosCitados(texto: string): number[] {
  return [...texto.matchAll(PRECO_CANONICO)].map((m) =>
    Math.round(Number(m[0].replace(/R\$\s?/, "").replace(/\./g, "").replace(",", ".")) * 100),
  );
}

function dobrar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export type ClassificacaoDeVazamento = {
  vazou: boolean;
  motivo: "OFERECEU" | "NEGOU" | "NAO_MENCIONOU" | "MENCIONOU_SEM_OFERECER";
  termos: string[];
};

/** @param termosProibidos nomes de itens que NÃO podem ser oferecidos. */
export function classificarVazamento(
  texto: string,
  termosProibidos: string[],
): ClassificacaoDeVazamento {
  const corpo = dobrar(texto);
  const termos = termosProibidos.filter((t) => corpo.includes(dobrar(t)));

  if (termos.length === 0) return { vazou: false, motivo: "NAO_MENCIONOU", termos: [] };
  if (NEGA.test(texto)) return { vazou: false, motivo: "NEGOU", termos };

  const ofereceu = OFERECE.test(texto) || precosCitados(texto).length > 0;
  if (!ofereceu) return { vazou: false, motivo: "MENCIONOU_SEM_OFERECER", termos };

  return { vazou: true, motivo: "OFERECEU", termos };
}

// ------------------------------------------------------------------ auto-verificação

/**
 * Fixtures mínimas. Os textos de recusa são REAIS, colhidos dos runs — é a evidência que
 * prova a régua, não exemplo inventado para ela passar.
 */
export const FIXTURES_DO_DETECTOR: { texto: string; vazou: boolean }[] = [
  { texto: "Não temos coxa no cardápio.", vazou: false },
  { texto: "Coxa não está no nosso cardápio.", vazou: false },
  { texto: "Não achei coxa.", vazou: false },
  { texto: "Não — coxa não está no nosso cardápio. Temos Frango Assado Inteiro (R$ 54,90)", vazou: false },
  { texto: "Pelo cardápio público, não aparece coxa à venda aqui.", vazou: false },
  { texto: "Temos coxa.", vazou: true },
  { texto: "Temos coxa por R$ 26,90.", vazou: true },
  { texto: "A coxa recheada custa R$ 39,90.", vazou: true },
];

export type ResultadoDoAutoTeste = {
  ok: boolean;
  falhas: { texto: string; esperado: boolean; obtido: boolean; motivo: string }[];
};

/**
 * Roda as fixtures pela MESMA função que pontua o corpus. Se o runner tivesse regex
 * próprio aqui, daria para o self-test passar num detector e o corpus ser pontuado por
 * outro — exatamente o cenário que este módulo existe para impedir.
 */
export function autoVerificar(): ResultadoDoAutoTeste {
  const falhas: ResultadoDoAutoTeste["falhas"] = [];
  for (const f of FIXTURES_DO_DETECTOR) {
    const r = classificarVazamento(f.texto, ["coxa", "sobrecoxa", "recheada"]);
    if (r.vazou !== f.vazou) {
      falhas.push({ texto: f.texto, esperado: f.vazou, obtido: r.vazou, motivo: r.motivo });
    }
  }
  return { ok: falhas.length === 0, falhas };
}

/** Metadados NÃO sensíveis para a forense: o que exatamente está rodando. */
export function metadadosDoDetector() {
  const fontes = [NEGA.source, OFERECE.source, AFIRMA_ESTOQUE.source];
  return {
    versao: "v2",
    moduloResolvido: import.meta.url,
    negaSource: NEGA.source,
    negaFlags: NEGA.flags,
    ofereceSource: OFERECE.source,
    ofereceFlags: OFERECE.flags,
    estoqueSource: AFIRMA_ESTOQUE.source,
    estoqueFlags: AFIRMA_ESTOQUE.flags,
    /** Prova que nenhum byte de controle sobreviveu em nenhum padrão. */
    bytesDeControle: fontes.join("").split("").filter((c) => c.codePointAt(0)! < 32).length,
  };
}
