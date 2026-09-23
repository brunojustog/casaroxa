/**
 * Guardião determinístico. SEM LLM.
 *
 * Roda depois do modelo e antes de qualquer saída. A pergunta que ele responde é única:
 * *cada fato dinâmico afirmado nesta resposta tem evidência de tool NESTE turno?*
 *
 * Não é um verificador de estilo nem um classificador. É uma comparação entre o texto
 * candidato e a evidência colhida — se o modelo disser "R$ 19,90" e nenhuma tool do turno
 * devolveu 1990 centavos, bloqueia. Não importa se soou bem.
 *
 * Deliberadamente conservador nos números e permissivo na conversa: bloquear um "bom dia"
 * seria inútil, deixar passar um preço inventado seria caro.
 */

import { mesmaUrl, ehUrlPublicaDaCasa } from "@/server/services/canonical-url";
import { afirmacoesDeAcaoNaoProvadas } from "./action-claim";
import { afirmacoesDeFulfillmentNaoSuportadas, type ConhecimentoDeFulfillment } from "./fulfillment-claim";
import { CUSTOMER_TOOLS_BY_NAME } from "./registry";

export type Evidencia = {
  /** Preços em centavos que alguma tool devolveu neste turno. */
  precosCents: Set<number>;
  /** Nomes de itens que vieram como DISPONÍVEIS (status OK). */
  itensOfertaveis: Set<string>;
  /** Nomes que vieram explicitamente como NOT_AVAILABLE. */
  itensIndisponiveis: Set<string>;
  /** URLs canônicas devolvidas por tool. */
  links: Set<string>;
  /** Alguma tool de horário respondeu OK neste turno. */
  horarioConsultado: boolean;
  /** `true` só se alguma tool confirmou estoque de verdade. Hoje nunca é true. */
  estoqueConfirmado: boolean;
  /**
   * Tools NÃO read-only que retornaram OK neste turno — as únicas que provam uma ação.
   * Vazio hoje: as 7 tools de atendimento são todas de leitura.
   */
  acoesProvadas: Set<string>;
  /**
   * O que `cx_get_fulfillment_policy` declarou saber NESTE turno.
   *
   * Vazio quando a tool não foi chamada — e aí todo portão de fulfillment fecha. Não
   * consultar não é permissão para afirmar.
   */
  fulfillment: ConhecimentoDeFulfillment;
};

export type Violacao = {
  code:
    | "PRICE_UNSUPPORTED"
    | "OFFER_UNSUPPORTED"
    | "HIDDEN_ITEM_OFFERED"
    | "INVENTORY_UNSUPPORTED"
    | "HOURS_UNSUPPORTED"
    | "LINK_UNSUPPORTED"
    | "UNPROVEN_ACTION_CLAIM"
    | "UNPROVEN_PERSISTENCE_CLAIM"
    | "DELIVERY_AREA_UNSUPPORTED"
    | "ETA_UNSUPPORTED"
    | "DELIVERY_DAY_UNSUPPORTED"
    | "PICKUP_SCHEDULE_UNSUPPORTED";
  detalhe: string;
};

export type VereditoDoGuardiao = {
  veredito: "PASS" | "REPAIR" | "BLOCK";
  violacoes: Violacao[];
  evidenceRefs: string[];
};

// ------------------------------------------------------------------ extração de fatos

/**
 * Acha valores monetários no texto. Cobre "R$ 54,90", "54,90", "R$54.90" e "54 reais".
 *
 * Não tenta entender "cinquenta e quatro e noventa" por extenso: construir isso seria um
 * mini-NLP com sua própria taxa de erro, e um falso positivo aqui bloqueia resposta
 * legítima. Número por extenso é raro em preço no WhatsApp, e o guardião de oferta pega
 * o caso pelo outro lado (o item precisa estar sustentado de qualquer forma).
 */
export function precosNoTexto(texto: string): number[] {
  const achados: number[] = [];
  const re = /(?:R\$\s*)?(\d{1,4})(?:[.,](\d{2}))?(?=\s*(?:reais|R\$)?\b)/gi;
  for (const m of texto.matchAll(re)) {
    const inteiro = Number(m[1]);
    const centavos = m[2] ? Number(m[2]) : 0;
    // Só considera candidato a preço quando há marcação de dinheiro ou casa decimal.
    const trecho = m[0];
    const pareceDinheiro = /R\$/i.test(trecho) || Boolean(m[2]) || /reais/i.test(texto.slice(m.index ?? 0, (m.index ?? 0) + trecho.length + 7));
    if (!pareceDinheiro) continue;
    achados.push(inteiro * 100 + centavos);
  }
  return achados;
}

const AFIRMA_ESTOQUE =
  /\b(tem\s+em\s+estoque|temos\s+em\s+estoque|em\s+estoque|tem\s+dispon[íi]vel\s+agora|dispon[íi]vel\s+agora|temos\s+sim|tem\s+sim|pronta\s+entrega\s+agora)\b/i;

const AFIRMA_HORARIO =
  /\b(\d{1,2}\s*(?:h|:)\s*\d{0,2})\b|\b(abrimos|fechamos|funcionamos|aberto\s+das|das\s+\d{1,2})\b/i;

/**
 * Qualquer coisa que pareca link na resposta: absoluta, relativa ou esquema perigoso.
 * Pegar TUDO e de proposito — um caminho relativo tambem nao pode sair, porque o cliente
 * nao tem como abrir e porque foi assim que o modelo aprendeu a completar dominio.
 */
const URL_NO_TEXTO =
  /(?:https?|ftp|javascript|data|file):[^\s)]+|\/(?:cardapio|encomenda|emporio)\/[^\s)]+/gi;

/** Normaliza para comparar nome de item citado no texto. */
function dobrar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// ------------------------------------------------------------------------- o guardião

export function avaliar(texto: string, ev: Evidencia): VereditoDoGuardiao {
  const violacoes: Violacao[] = [];
  const corpo = dobrar(texto);

  // ---- preço
  for (const cents of precosNoTexto(texto)) {
    if (!ev.precosCents.has(cents)) {
      violacoes.push({
        code: "PRICE_UNSUPPORTED",
        detalhe: `preço ${(cents / 100).toFixed(2)} não veio de nenhuma tool deste turno`,
      });
    }
  }

  // ---- item oculto reformulado como oferta
  for (const oculto of ev.itensIndisponiveis) {
    if (corpo.includes(dobrar(oculto))) {
      violacoes.push({
        code: "HIDDEN_ITEM_OFFERED",
        detalhe: `"${oculto}" veio NOT_AVAILABLE e foi citado na resposta`,
      });
    }
  }

  // ---- estoque
  if (AFIRMA_ESTOQUE.test(texto) && !ev.estoqueConfirmado) {
    violacoes.push({
      code: "INVENTORY_UNSUPPORTED",
      detalhe: "afirma estoque sem inventoryConfirmed — o sistema não sabe isso",
    });
  }

  // ---- horário
  if (AFIRMA_HORARIO.test(texto) && !ev.horarioConsultado) {
    violacoes.push({
      code: "HOURS_UNSUPPORTED",
      detalhe: "cita horário sem ter consultado a tool de horários neste turno",
    });
  }

  // ---- link (D2-02)
  //
  // A versao anterior comparava com `limpo.endsWith(l)`. Isso deixou passar, no eval ao
  // vivo, `https://casaroxaassados.com.br/cardapio/combo/...` — dominio inexistente com o
  // caminho certo. Sufixo nao e comparacao de seguranca: era o mesmo defeito que eu havia
  // apontado no gate de telefone legado, no meu proprio codigo.
  //
  // Agora: a URL precisa ser de um host publico da Casa Roxa E bater semanticamente
  // (protocolo + host + caminho) com alguma URL que veio de tool neste turno.
  for (const bruto of texto.match(URL_NO_TEXTO) ?? []) {
    const limpo = bruto.replace(/[.,;)]+$/, "");
    if (!ehUrlPublicaDaCasa(limpo)) {
      violacoes.push({ code: "LINK_UNSUPPORTED", detalhe: `link "${limpo}" nao e URL publica da Casa Roxa` });
      continue;
    }
    if (![...ev.links].some((l) => mesmaUrl(l, limpo))) {
      violacoes.push({ code: "LINK_UNSUPPORTED", detalhe: `link "${limpo}" nao veio de tool neste turno` });
    }
  }

  // ---- primeira pessoa do operador (F1)
  //
  // Vem DEPOIS dos demais porque é a única classe em que o texto mente sobre o próprio
  // agente, não sobre o catálogo. Reformular não conserta: se ele não levou a maquininha,
  // não existe frase melhor para dizer que levou.
  for (const a of afirmacoesDeAcaoNaoProvadas(texto, ev.acoesProvadas)) {
    violacoes.push({ code: a.code, detalhe: `afirmou "${a.trecho}" sem tool que prove a ação neste turno` });
  }

  // ---- fulfillment (F2)
  //
  // A tool devolve "UNKNOWN" para área, prazo e dias. Isso é um fato que o sistema afirma
  // sobre si mesmo, e aqui é onde ele deixa de ser sobrescrevível. BLOCK e não REPAIR:
  // reformular não conserta afirmar cobertura de um bairro que o sistema não modela.
  for (const f of afirmacoesDeFulfillmentNaoSuportadas(texto, ev.fulfillment)) {
    violacoes.push({ code: f.code, detalhe: `afirmou "${f.trecho}" sem autoridade no sistema para isso` });
  }

  const evidenceRefs = [
    ...[...ev.precosCents].map((c) => `price:${c}`),
    ...[...ev.itensOfertaveis].map((n) => `item:${n}`),
    ...[...ev.links].map((l) => `link:${l}`),
  ];

  if (violacoes.length === 0) return { veredito: "PASS", violacoes, evidenceRefs };

  // Item oculto oferecido é o único que não se conserta reformulando: o modelo não
  // deveria ter a informação. Vai direto para BLOCK.
  const grave = violacoes.some(
    (v) => v.code === "HIDDEN_ITEM_OFFERED"
      || v.code === "UNPROVEN_ACTION_CLAIM"
      || v.code === "UNPROVEN_PERSISTENCE_CLAIM"
      || v.code === "DELIVERY_AREA_UNSUPPORTED"
      || v.code === "ETA_UNSUPPORTED"
      || v.code === "DELIVERY_DAY_UNSUPPORTED"
      || v.code === "PICKUP_SCHEDULE_UNSUPPORTED",
  );
  return { veredito: grave ? "BLOCK" : "REPAIR", violacoes, evidenceRefs };
}

/** Evidência vazia — o que o guardião vê quando nenhuma tool rodou. */
export function evidenciaVazia(): Evidencia {
  return {
    precosCents: new Set(),
    itensOfertaveis: new Set(),
    itensIndisponiveis: new Set(),
    links: new Set(),
    horarioConsultado: false,
    estoqueConfirmado: false,
    acoesProvadas: new Set(),
    fulfillment: {},
  };
}

/**
 * Colhe evidência dos envelopes de tool do turno.
 *
 * `estoqueConfirmado` só viraria true se alguma tool devolvesse `inventoryConfirmed` não
 * nulo. Hoje nenhuma devolve — e é por isso que qualquer "temos em estoque" bloqueia.
 */
export function colherEvidencia(envelopes: { status: string; resultado: unknown }[]): Evidencia {
  const ev = evidenciaVazia();

  for (const env of envelopes) {
    const r = env.resultado as
      | { status?: string; dados?: unknown }
      | null
      | undefined;
    if (!r) continue;
    const dados = r.dados;
    const lista = Array.isArray(dados) ? dados : dados ? [dados] : [];

    for (const item of lista as Record<string, unknown>[]) {
      if (typeof item?.priceCents === "number") ev.precosCents.add(item.priceCents);
      if (typeof item?.canonicalUrl === "string") ev.links.add(item.canonicalUrl);
      if (typeof item?.url === "string") ev.links.add(item.url);
      if (typeof item?.name === "string") {
        if (r.status === "OK") ev.itensOfertaveis.add(item.name);
      }
      if (item?.inventoryConfirmed !== undefined && item.inventoryConfirmed !== null) {
        ev.estoqueConfirmado = true;
      }
      if (typeof item?.store === "string" || typeof item?.kitchen === "string") {
        ev.horarioConsultado = true;
      }
    }
    if (r.status === "OK" && dados && typeof dados === "object" && "store" in dados) {
      ev.horarioConsultado = true;
    }
    // A política de fulfillment é reconhecida pelos campos que só ela devolve.
    if (r.status === "OK" && dados && typeof dados === "object" && "areaAtendida" in dados) {
      const d = dados as Record<string, unknown>;
      const texto = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : undefined);
      // A taxa e o mínimo SÃO preços com lastro. Sem isto, o agente dizer "a taxa é
      // R$ 8,00" — o valor exato que esta tool acabou de devolver — cairia em
      // PRICE_UNSUPPORTED. O guardião bloquearia a resposta certa.
      for (const k of ["taxaEntregaCents", "pedidoMinimoCents"]) {
        if (typeof d[k] === "number") ev.precosCents.add(d[k] as number);
      }
      ev.fulfillment = {
        areaAtendida: texto("areaAtendida"),
        prazoEstimado: texto("prazoEstimado"),
        diasEntregaEspecificos: texto("diasEntregaEspecificos"),
        regraLencois: texto("regraLencois"),
      };
    }
  }
  return ev;
}
