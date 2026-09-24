"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, Hand, MessageCircle, Power, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { setConversationHandoffAction } from "@/server/actions/attendant";

type Msg = { id: string; role: string; content: string; createdAt: string };
type Conv = {
  id: string;
  phone: string;
  displayName: string | null;
  customerName: string | null;
  handedOff: boolean;
  origin: string | null;
  originApp: string | null;
  originAdTitle: string | null;
  originAdUrl: string | null;
  lastMessageAt: string;
  messages: Msg[];
};
type OriginSummary = {
  total: number;
  ads: number;
  organic: number;
  topAds: { title: string | null; adId: string | null; count: number }[];
};

/** Rótulo amigável da origem (📣 Anúncio Instagram / Direto). */
function originLabel(origin: string | null, app: string | null): string | null {
  if (!origin) return null;
  if (origin.startsWith("ANUNCIO")) {
    const plat = app
      ? app.charAt(0).toUpperCase() + app.slice(1)
      : origin.replace("ANUNCIO_", "");
    return `📣 Anúncio ${plat}`;
  }
  return origin;
}

export function AttendantClient({
  originSummary,
  conversations,
}: {
  originSummary: OriginSummary;
  conversations: Conv[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);



  function setHandoff(id: string, handedOff: boolean) {
    startTransition(async () => {
      const res = await setConversationHandoffAction(id, handedOff);
      if (!res.ok) window.alert(res.error);
      router.refresh();
    });
  }


  return (
    <div className="space-y-5">
      {/*
        ATENDENTE AUTOMATICO APOSENTADO (G0.8).
        Aqui ficavam a chave geral e a lista de telefones do modo teste. Os dois campos
        continuam no banco, mas nao controlam mais nada — e painel que mostra controle
        inexistente e pior que painel sem controle nenhum.
      */}
      <div className="rounded-xl border-2 border-slate-200 bg-slate-50 p-4">
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 h-8 w-8 shrink-0 text-slate-400" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">
              Resposta automatica: <span className="text-slate-500">DESATIVADA</span>
            </p>
            <p className="mt-1 text-xs text-slate-600">
              O atendente que respondia sozinho rodava na Anthropic e foi desligado. Nenhum
              cliente recebe resposta automatica no momento.
            </p>
            <p className="mt-2 text-xs text-slate-600">
              As conversas <strong>continuam sendo registradas</strong>, com a origem do
              anuncio, e voce pode assumir qualquer uma aqui embaixo.
            </p>
          </div>
        </div>
      </div>

      {/* Origem das conversas */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">De onde vêm as conversas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {originSummary.total}
              </p>
              <p className="text-xs text-slate-500">conversas</p>
            </div>
            <div className="rounded-lg bg-roxa-50 p-3">
              <p className="text-2xl font-bold tabular-nums text-roxa-700">
                {originSummary.ads}
              </p>
              <p className="text-xs text-slate-500">📣 de anúncio</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {originSummary.organic}
              </p>
              <p className="text-xs text-slate-500">diretas/orgânicas</p>
            </div>
          </div>
          {originSummary.topAds.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Anúncios que mais trouxeram contato
              </p>
              <ul className="space-y-1">
                {originSummary.topAds.map((a, i) => (
                  <li
                    key={`${a.adId ?? i}`}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="min-w-0 truncate text-slate-700">
                      {a.title ?? `Anúncio ${a.adId ?? "?"}`}
                    </span>
                    <span className="shrink-0 rounded-full bg-roxa-100 px-2 py-0.5 text-xs font-semibold text-roxa-700">
                      {a.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Conversas */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>Conversas recentes</span>
            <button
              type="button"
              onClick={() => router.refresh()}
              className="inline-flex items-center gap-1 text-xs font-normal text-roxa-700 hover:underline"
            >
              <RefreshCw className="h-3 w-3" /> atualizar
            </button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {conversations.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">
              Nenhuma conversa ainda. Assim que alguém mandar mensagem no WhatsApp da loja, ela
              aparece aqui.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {conversations.map((c) => (
                <li key={c.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <MessageCircle className="h-4 w-4 text-slate-400" />
                    <span className="text-sm font-semibold text-slate-900">
                      {c.customerName ?? c.displayName ?? `+${c.phone}`}
                    </span>
                    <span className="text-xs text-slate-400">+{c.phone}</span>
                    {c.handedOff ? (
                      <Badge tone="warning">com humano</Badge>
                    ) : (
                      <Badge tone="success">com a IA</Badge>
                    )}
                    {originLabel(c.origin, c.originApp) && (
                      <span
                        className="inline-flex items-center rounded-full bg-roxa-100 px-2 py-0.5 text-[11px] font-semibold text-roxa-700"
                        title={
                          c.originAdTitle
                            ? `Anúncio: ${c.originAdTitle}${c.originAdUrl ? `\n${c.originAdUrl}` : ""}`
                            : undefined
                        }
                      >
                        {originLabel(c.origin, c.originApp)}
                      </span>
                    )}
                    <span className="ml-auto text-xs text-slate-400">
                      {new Date(c.lastMessageAt).toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setHandoff(c.id, !c.handedOff)}
                      disabled={isPending}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:border-roxa-300 hover:text-roxa-700"
                      title={c.handedOff ? "Devolver pra IA" : "Assumir conversa (IA silencia)"}
                    >
                      {c.handedOff ? (
                        <>
                          <Bot className="h-3 w-3" /> Devolver pra IA
                        </>
                      ) : (
                        <>
                          <Hand className="h-3 w-3" /> Assumir
                        </>
                      )}
                    </button>
                  </div>
                  <div className="mt-2 space-y-1 pl-6">
                    {c.messages.map((m) => (
                      <p
                        key={m.id}
                        className={`text-xs ${
                          m.role === "USER"
                            ? "text-slate-800"
                            : m.role === "ASSISTANT"
                              ? "text-roxa-700"
                              : "italic text-amber-700"
                        }`}
                      >
                        <span className="font-semibold">
                          {m.role === "USER" ? "Cliente" : m.role === "ASSISTANT" ? "IA" : "•"}:
                        </span>{" "}
                        {m.content.length > 220 ? `${m.content.slice(0, 220)}…` : m.content}
                      </p>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
