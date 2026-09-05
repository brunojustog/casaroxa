import { z } from "zod";

/**
 * Entrada da ação canônica de OperationalOrder (B2.5 / doc 98). Compartilhado client/server.
 * A UI pede só `{ canonicalId, action }` — o orchestrator decide a primitive.
 */
export const OPERATIONAL_ACTIONS = ["CONFIRM", "START_PRODUCTION", "MARK_READY", "START_DELIVERY", "COMPLETE"] as const;
/** Tipo canônico da ação — fonte client/server safe (sem depender de módulo server). */
export type OperationalAction = (typeof OPERATIONAL_ACTIONS)[number];

export const operationalActionSchema = z.object({
  canonicalId: z.string().min(1),
  action: z.enum(OPERATIONAL_ACTIONS),
});
export type OperationalActionInput = z.infer<typeof operationalActionSchema>;
