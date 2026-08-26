/**
 * AI-02 3.2 — semântica de execução das tools DESTRUTIVAS.
 *
 * Classifica cada tool destrutiva para decidir, numa FALHA, entre:
 *   - FAILED       → falha CONHECIDA e sem efeito (rollback comprovado);
 *   - NEEDS_REVIEW → resultado INCERTO/ambíguo (revisar à mão, nunca reexecutar).
 *
 * Classes:
 *   - TRANSACTIONAL_DB     : muda só o banco, dentro de $transaction / escrita
 *                            atômica → uma falha faz rollback (nenhum efeito).
 *   - IDEMPOTENT           : escrita de banco idempotente (reaplicar = no-op);
 *                            trata a falha como TRANSACTIONAL_DB.
 *   - EXTERNAL_SIDE_EFFECT : faz I/O externo (ex.: WhatsApp) — um {ok:false}
 *                            ou timeout pode ter deixado efeito parcial → incerto.
 *   - UNKNOWN              : múltiplos efeitos / não-idempotente / I/O externo
 *                            combinado (ex.: sorteio + notificação) → incerto.
 *
 * Auditoria das 10 tools (ver `23-LOTE3.2-EXECUTION-SEMANTICS.md`):
 *   cancel_sale               TRANSACTIONAL_DB  (cancelSale em $transaction; reverte estoque)
 *   register_stock_movement   TRANSACTIONAL_DB  (stockMovement.create atômico)
 *   update_product_price      TRANSACTIONAL_DB  (setProductSalePrice em $transaction + cascata)
 *   update_combo_price        TRANSACTIONAL_DB  ($transaction + cascata)
 *   update_ingredient_cost    TRANSACTIONAL_DB  (updateIngredient em $transaction + cascata de custo)
 *   set_product_active        IDEMPOTENT        (flag active — reaplicar = no-op)
 *   set_combo_active          IDEMPOTENT        (flag active)
 *   set_ingredient_active     IDEMPOTENT        (flag active)
 *   send_whatsapp_message     EXTERNAL_SIDE_EFFECT (HTTP WuzAPI; sem try/catch → throw propaga)
 *   draw_raffle               UNKNOWN           (pick aleatório irreversível + WhatsApp ao ganhador)
 */
export type ToolExecutionClass =
  | "TRANSACTIONAL_DB"
  | "IDEMPOTENT"
  | "EXTERNAL_SIDE_EFFECT"
  | "UNKNOWN";

export const TOOL_EXECUTION_SEMANTICS: Record<string, ToolExecutionClass> = {
  cancel_sale: "TRANSACTIONAL_DB",
  register_stock_movement: "TRANSACTIONAL_DB",
  update_product_price: "TRANSACTIONAL_DB",
  update_combo_price: "TRANSACTIONAL_DB",
  update_ingredient_cost: "TRANSACTIONAL_DB",
  set_product_active: "IDEMPOTENT",
  set_combo_active: "IDEMPOTENT",
  set_ingredient_active: "IDEMPOTENT",
  send_whatsapp_message: "EXTERNAL_SIDE_EFFECT",
  draw_raffle: "UNKNOWN",
};

export function classifyTool(toolName: string | null | undefined): ToolExecutionClass {
  // Default seguro: desconhecida → UNKNOWN (trata falha como incerta).
  return (toolName && TOOL_EXECUTION_SEMANTICS[toolName]) || "UNKNOWN";
}

/** Tipo da falha observada ao executar a tool. */
export type FailureKind =
  // A tool capturou o erro e devolveu `{ ok:false }` — falha controlada.
  | "soft"
  // Um erro ESCAPOU da tool (throw/timeout) — não capturado, resultado incerto.
  | "thrown";

/**
 * Decide o estado final numa falha, conforme a classe da tool + o tipo de falha.
 *
 *   - throw/timeout SEMPRE → NEEDS_REVIEW (ambíguo para qualquer classe: o
 *     efeito pode ter ocorrido antes do erro).
 *   - {ok:false} (soft):
 *       TRANSACTIONAL_DB / IDEMPOTENT → FAILED  (rollback comprovado, sem efeito);
 *       EXTERNAL_SIDE_EFFECT / UNKNOWN → NEEDS_REVIEW (efeito externo possivelmente
 *       parcial — não dá pra provar que nada saiu).
 */
export function failureStatusFor(
  toolName: string | null | undefined,
  kind: FailureKind,
): "FAILED" | "NEEDS_REVIEW" {
  if (kind === "thrown") return "NEEDS_REVIEW";
  const cls = classifyTool(toolName);
  return cls === "TRANSACTIONAL_DB" || cls === "IDEMPOTENT"
    ? "FAILED"
    : "NEEDS_REVIEW";
}
