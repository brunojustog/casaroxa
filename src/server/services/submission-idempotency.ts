import { Prisma } from "@prisma/client";

/**
 * DATA/*-SUBMISSION-IDEMPOTENCY-01 — utilidades do claim atômico de submissão pública.
 *
 * O invariante é o índice UNIQUE em `submissionId` (OrderRequest/Sale). O fluxo é sempre:
 *   validate → INSERT(submissionId) → winner commita → loser recebe P2002 → loser LÊ o vencedor →
 *   compara a MESMA intenção → retorna o mesmo resultado lógico (replay) OU conflito tipado.
 * Nunca SELECT-then-INSERT (isso repetiria o padrão de corrida dos findings DATA anteriores).
 */

/** Conflito tipado: mesma submissionId com intenção materialmente diferente (não é replay legítimo). */
export class SubmissionConflictError extends Error {
  constructor(message = "Detectamos uma mudança no seu pedido. Recarregue a página e tente de novo.") {
    super(message);
    this.name = "SubmissionConflictError";
  }
}

/**
 * A exceção é o conflito do UNIQUE de `submissionId` (e SÓ dele)? Outros uniques do create
 * (number, saleId, …) continuam sendo erros próprios — não viram replay (ponto 14).
 */
export function isSubmissionConflict(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  const target = e.meta?.target;
  const asText = Array.isArray(target) ? target.join(",") : String(target ?? "");
  return asText.includes("submissionId");
}
