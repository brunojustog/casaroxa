/**
 * Impressoras térmicas da loja — dois agentes locais, um por impressora.
 *
 *   CAIXA   (9123) impressora da frente, 80 mm → cupom da venda/encomenda.
 *   COZINHA (9124) MTP-II Bluetooth na cozinha, 58 mm → comanda da produção.
 *
 * Os dois agentes rodam no computador do caixa e falam o mesmo protocolo
 * (`GET /ping` · `POST /print {text}`). O da cozinha responde texto puro
 * ("impresso"), o do caixa responde JSON — `enviarParaAgente` aceita os dois.
 *
 * Regra de ouro da operação: comanda NUNCA se perde. Se a cozinha não
 * responder (impressora desligada, sem bateria ou fora do alcance do
 * Bluetooth), quem chama cai de volta na impressora do caixa.
 */
export const AGENTE_CAIXA = "http://localhost:9123";
export const AGENTE_COZINHA = "http://localhost:9124";

/** Colunas de cada papel (fonte padrão da térmica). */
export const COLUNAS_CAIXA = 42; // 80 mm
export const COLUNAS_COZINHA = 32; // 58 mm

export async function agenteVivo(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const r = await fetch(`${url}/ping`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch {
    return false;
  }
}

export async function enviarParaAgente(url: string, text: string): Promise<void> {
  const r = await fetch(`${url}/print`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`impressora respondeu ${r.status}`);
  // Agente do caixa devolve JSON {ok}; o da cozinha devolve "impresso".
  const corpo = (await r.text()).trim();
  if (corpo.startsWith("{")) {
    const out = JSON.parse(corpo) as { ok?: boolean; error?: string };
    if (out.ok === false) throw new Error(out.error ?? "impressora não respondeu");
  }
}

/** Busca o texto já formatado de uma das rotas de impressão do sistema. */
export async function textoDaRota(rota: string, id: string, colunas?: number): Promise<string> {
  const qs = colunas ? `?w=${colunas}` : "";
  const r = await fetch(`/api/pdv/${rota}/${id}${qs}`);
  if (!r.ok) throw new Error(`falha ao gerar ${rota}`);
  return r.text();
}
