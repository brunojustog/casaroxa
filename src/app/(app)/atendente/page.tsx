import { PageHeader } from "@/components/layout/PageHeader";
import { AttendantClient } from "@/components/attendant/AttendantClient";
import {
  listWaConversations,
  getWaOriginSummary,
} from "@/server/ai/attendant.service";

export const dynamic = "force-dynamic";

export default async function AtendentePage() {
  // A leitura de Settings e do custo saiu junto com os controles: o atendente automatico
  // foi aposentado, entao nao ha chave para mostrar nem gasto novo para acompanhar.
  const [conversations, originSummary] = await Promise.all([
    listWaConversations(),
    getWaOriginSummary(),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Atendente IA — WhatsApp"
          description="Conversas do WhatsApp da loja. A resposta automática está desativada."
      />
      <AttendantClient
        originSummary={originSummary}
        conversations={conversations.map((c) => ({
          id: c.id,
          phone: c.phone,
          displayName: c.displayName,
          customerName: c.customer?.name ?? null,
          handedOff: c.handedOff,
          origin: c.origin,
          originApp: c.originApp,
          originAdTitle: c.originAdTitle,
          originAdUrl: c.originAdUrl,
          lastMessageAt: c.lastMessageAt.toISOString(),
          messages: c.messages
            .slice()
            .reverse()
            .map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              createdAt: m.createdAt.toISOString(),
            })),
        }))}
      />
    </div>
  );
}
