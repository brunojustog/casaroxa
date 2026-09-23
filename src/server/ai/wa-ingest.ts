/**
 * Vocabulário de ingestão do webhook do WhatsApp.
 *
 * Mora no domínio, não no banco. `WaEventStatus` é um enum de Postgres e diz respeito ao
 * **processamento** de um evento (PROCESSING, PROCESSED, QUARANTINED, RATE_LIMITED,
 * FAILED). Enfiar `IGNORED_NO_TEXT` ali faria um enum responder por duas perguntas
 * diferentes — "como foi processado?" e "por que entrou no banco?" — e todo consumidor
 * existente de `status` passaria a receber um valor que não previa.
 *
 * Como String, o vocabulário pode crescer sem migration enquanto ainda está se formando.
 * Quando estabilizar, vira enum com uma migration só.
 */

export const DISPOSICAO_DE_INGESTAO = {
  /** Virou `WaMessage` e seguiu o caminho normal. */
  PROCESSED: "PROCESSED",
  /**
   * Mensagem sem texto — foto, áudio, vídeo, figurinha. Antes disto ela sumia: era
   * descartada antes de gravar `WaMessage` **e** antes de gravar `WaWebhookEvent`, então
   * "quantos clientes dependem de mídia" não tinha resposta possível. Agora existe a
   * linha de observação; o conteúdo continua sem ser tocado.
   */
  IGNORED_NO_TEXT: "IGNORED_NO_TEXT",
} as const;

export type DisposicaoDeIngestao =
  (typeof DISPOSICAO_DE_INGESTAO)[keyof typeof DISPOSICAO_DE_INGESTAO];

export const DISPOSICOES_CONHECIDAS: readonly string[] = Object.values(DISPOSICAO_DE_INGESTAO);

export function ehDisposicaoConhecida(v: string | null | undefined): v is DisposicaoDeIngestao {
  return typeof v === "string" && DISPOSICOES_CONHECIDAS.includes(v);
}
