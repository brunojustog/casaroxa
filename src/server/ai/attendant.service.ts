/**
 * Ingestao de mensagens do WhatsApp — SEM runtime de IA proprio.
 *
 * ESTE ARQUIVO PERDEU O ATENDENTE. Ate a G0.8 ele continha um atendente completo em
 * Anthropic: prompt, contexto vivo do cardapio, chamada de modelo, handoff automatico e
 * envio de resposta. Tudo isso foi APOSENTADO — a arquitetura passou a ser OpenAI-only e o
 * sucessor e o agente novo (`src/ai/customer`), com tools tipadas, guardiao, rollout e
 * marca d'agua.
 *
 * O que a producao mostrou, e que sustentou a decisao:
 *
 *     10 respostas em toda a historia do atendente legado
 *     todas para UMA conversa — o telefone de teste do Bruno
 *     ultima em 2026-08-27 · clientes reais atendidos: 0
 *
 * O QUE SOBREVIVEU, E POR QUE:
 *
 *   · GRAVACAO SEMPRE. Conversa, mensagem e ORIGEM DE ANUNCIO sao registradas para toda
 *     mensagem que chega, com ou sem IA. E historico e e atribuicao de midia paga; perder
 *     isso seria perder dado que nao volta.
 *   · DECISAO DE POSSE. Uma so, deterministica, depois da gravacao e antes de qualquer
 *     geracao. Hoje decide entre HUMAN, NEW_AGENT e NONE.
 *   · PAINEL. Listagem, resumo de origem e assumir/devolver conversa — tudo operado por
 *     gente, nenhum modelo envolvido.
 *
 * O QUE SAIU JUNTO, DE PROPOSITO:
 *
 *   · `buildLiveContext` (o prompt do cardapio) — era o contexto do modelo legado. A
 *     autoridade publica que ele usava (`PUBLICAMENTE_A_VENDA`) continua viva e em uso
 *     pelas tools do agente novo, entao o AI-SAFE-002 nao se perde: muda de casa.
 *   · `doHandoff` automatico — mandava "ja chamei alguem da equipe" para o cliente. Sem o
 *     legado nao ha resposta automatica nenhuma ate a G1, e isso e decisao declarada.
 *     Assumir conversa continua existindo, pelo painel, com gente clicando.
 */
import { prisma } from "@/lib/prisma";
import { decidirDonoDaResposta } from "./inbound-router.service";

export function normalizePhone(raw: string): string {
  let p = raw.replace(/\D/g, "");
  if (p.length === 10 || p.length === 11) p = `55${p}`;
  return p;
}

export type IncomingWaReferral = {
  origin: string;
  originApp: string | null;
  originAdId: string | null;
  originAdTitle: string | null;
  originAdUrl: string | null;
  ctwaClid: string | null;
};

export type IncomingWaMessage = {
  phone: string;
  text: string;
  displayName?: string | null;
  isGroup?: boolean;
  fromMe?: boolean;
  /** Origem do anuncio (Click-to-WhatsApp), quando presente. */
  referral?: IncomingWaReferral | null;
};

/**
 * Processa uma mensagem recebida no WhatsApp. Retorna o que aconteceu
 * (pra log do webhook) — nunca lanca.
 */
export async function handleIncomingWaMessage(
  msg: IncomingWaMessage,
): Promise<{ action: string; reply?: string }> {
  try {
    if (msg.fromMe) return { action: "ignored_from_me" };
    if (msg.isGroup) return { action: "ignored_group" };
    const text = (msg.text ?? "").trim();
    if (!text) return { action: "ignored_empty" };
    if (text.length > 2000) return { action: "ignored_too_long" };

    const phone = normalizePhone(msg.phone);
    if (phone.length < 12) return { action: "ignored_bad_phone" };

    // Conversa (vincula Customer por telefone quando existir).
    // IMPORTANTE: gravamos SEMPRE — mesmo com a IA desligada ou fora do modo
    // teste — pra não perder o histórico nem a ORIGEM (anúncio) do cliente.
    // Os gates de RESPOSTA da IA vêm depois, já com a conversa registrada.
    const customer = await prisma.customer.findFirst({
      where: { phone: { endsWith: phone.slice(-10) } },
      select: { id: true, name: true },
    });
    const ref = msg.referral ?? null;
    const conv = await prisma.waConversation.upsert({
      where: { phone },
      create: {
        phone,
        displayName: msg.displayName ?? null,
        customerId: customer?.id ?? null,
        origin: ref?.origin ?? null,
        originApp: ref?.originApp ?? null,
        originAdId: ref?.originAdId ?? null,
        originAdTitle: ref?.originAdTitle ?? null,
        originAdUrl: ref?.originAdUrl ?? null,
        ctwaClid: ref?.ctwaClid ?? null,
      },
      update: {
        lastMessageAt: new Date(),
        displayName: msg.displayName ?? undefined,
        customerId: customer?.id ?? undefined,
      },
    });

    // First-touch: se a conversa já existia sem origem e agora chegou um
    // referral de anúncio, grava a origem (não sobrescreve uma já existente).
    if (ref && !conv.origin) {
      await prisma.waConversation.update({
        where: { id: conv.id },
        data: {
          origin: ref.origin,
          originApp: ref.originApp,
          originAdId: ref.originAdId,
          originAdTitle: ref.originAdTitle,
          originAdUrl: ref.originAdUrl,
          ctwaClid: ref.ctwaClid,
        },
      });
    }

    const registrada = await prisma.waMessage.create({
      data: { conversationId: conv.id, role: "USER", content: text },
    });

    // ---- Daqui pra baixo e a RESPOSTA (conversa/origem ja gravadas) ----
    //
    // PONTO UNICO DE DECISAO DE POSSE. `registrada.createdAt` e a chegada REAL da
    // mensagem, nao "agora" — e o que sustenta a marca d'agua do AI-SAFE-003.
    const rota = await decidirDonoDaResposta({
      telefone: phone,
      mensagemEm: registrada.createdAt,
      conversaEntregueAHumano: conv.handedOff,
    });

    if (rota.dono === "NEW_AGENT") {
      const { atenderComAgenteNovo } = await import("./new-agent-bridge");
      return await atenderComAgenteNovo({
        conversationId: conv.id,
        telefone: phone,
        customerId: customer?.id ?? null,
        mensagem: text,
        motivoDaPosse: rota.motivo,
      });
    }

    // HUMAN e NONE: silencio NOMEADO. Nao existe mais um "senao" para onde cair — o
    // caminho Anthropic foi REMOVIDO, nao desligado.
    return { action: rota.codigo };
  } catch (e) {
    console.error("[wa-ingest] erro:", e instanceof Error ? e.message : e);
    return { action: "error" };
  }
}

// ---------- painel ----------

export async function listWaConversations(limit = 50) {
  return prisma.waConversation.findMany({
    orderBy: { lastMessageAt: "desc" },
    take: limit,
    include: {
      customer: { select: { name: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 6 },
    },
  });
}

/** Resumo de origem das conversas: quantas vieram de anúncio vs direto. */
export async function getWaOriginSummary() {
  const [total, ads, byAd] = await Promise.all([
    prisma.waConversation.count(),
    prisma.waConversation.count({ where: { origin: { not: null } } }),
    prisma.waConversation.groupBy({
      by: ["originAdTitle", "originAdId"],
      where: { origin: { not: null } },
      _count: { _all: true },
    }),
  ]);
  return {
    total,
    ads,
    organic: total - ads,
    topAds: byAd
      .map((r) => ({
        title: r.originAdTitle,
        adId: r.originAdId,
        count: r._count._all,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
  };
}

export async function setConversationHandoff(id: string, handedOff: boolean) {
  return prisma.waConversation.update({
    where: { id },
    data: { handedOff, handedOffAt: handedOff ? new Date() : null },
  });
}
