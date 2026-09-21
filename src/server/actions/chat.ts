"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  deleteConversation,
  sendMessage,
  type SendMessageResult,
} from "@/server/ai/chat.service";
import {
  BusinessError,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

const sendMessageSchema = z.object({
  conversationId: z.string().optional().nullable(),
  message: z.string().trim().min(1, "Mensagem vazia.").max(4000, "Mensagem muito longa (máx 4000)."),
});

/**
 * O assistente administrativo e ADMIN_ONLY.
 *
 * Nao basta as tools de ESCRITA checarem papel no executor (elas ja checam). O assistente
 * agrega LEITURA ampla — list_customers, get_customer, get_dashboard_summary,
 * calculate_suggested_price, list_recent_purchases — e leitura sensivel tambem e
 * autoridade. Deixa-lo aberto a OPERADOR seria um caminho alternativo para exatamente os
 * dados que as paginas ADMIN_ONLY mostram, obtidos por conversa em vez de por URL.
 *
 * O gate vive AQUI, no servidor, e nao apenas na pagina: requisicao direta a server action
 * por um OPERADOR precisa ser recusada mesmo sem passar pela navegacao.
 */
export async function sendChatMessageAction(
  raw: unknown,
): Promise<ActionResult<SendMessageResult>> {
  const result = await runAction(async () => {
    const user = await requireRole("ADMIN");
    const parsed = sendMessageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    return sendMessage({
      conversationId: parsed.data.conversationId ?? undefined,
      userMessage: parsed.data.message,
      userId: user.id,
      userRole: user.role ?? undefined,
    });
  });
  if (result.ok) {
    revalidatePath("/assistente");
    if (result.data) revalidatePath(`/assistente/${result.data.conversationId}`);
  }
  return result;
}

export async function deleteConversationAction(id: string): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    await deleteConversation(id);
  });
  if (result.ok) revalidatePath("/assistente");
  return result;
}
