"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, Hand, MessageCircle, Power, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { lerTelefonesDeTeste } from "@/domain/legacy-eligibility";
import {
  setAttendantTestPhonesAction,
  setConversationHandoffAction,
  toggleAttendantAction,
} from "@/server/actions/attendant";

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
  enabled,
  testPhones,
  webhookConfigured,
  usageCount30d,
  usageCostUsd30d,
  originSummary,
  conversations,
}: {
  enabled: boolean;
  testPhones: string;
  webhookConfigured: boolean;
  usageCount30d: number;
  usageCostUsd30d: number;
  originSummary: OriginSummary;
  conversations: Conv[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [phones, setPhones] = useState(testPhones);
  const [msg, setMsg] = useState<string | null>(null);

  function toggle() {
    startTransition(async () => {
      const res = await toggleAttendantAction(!enabled);
      if (!res.ok) window.alert(res.error);
      router.refresh();
    });
  }

  function savePhones() {
    setMsg(null);
    startTransition(async () => {
      const res = await setAttendantTestPhonesAction(phones);
      setMsg(res.ok ? "✓ Salvo" : res.error);
      router.refresh();
    });
  }

  function setHandoff(id: string, handedOff: boolean) {
    startTransition(async () => {
      const res = await setConversationHandoffAction(id, handedOff);
      if (!res.ok) window.alert(res.error);
      router.refresh();
    });
  }

  // AI-SAFE-001 (G0.6): o painel agora deriva o estado da MESMA autoridade que decide de
  // verdade quem recebe resposta. Antes ele derivava de "tem texto no campo", e por isso
  // dizia "respondendo a todos" justamente quando a lista estava vazia — que era o caso em
  // que a IA de fato respondia a todos. Com a regra nova, lista vazia é NINGUÉM, e o painel
  // precisa dizer isso, senão o atendente fica mudo em silêncio.
  const numerosValidos = lerTelefonesDeTeste(testPhones);
  const listaVazia = numerosValidos.length === 0;
  /** Campo com texto que não produz nenhum telefone válido — ex.: "(14) 99663-2710". */
  const campoInvalido = testPhones.trim().length > 0 && listaVazia;

  return (
    <div className="space-y-5">
      {/* Chave geral */}
      <div
        className={`flex flex-wrap items-center gap-3 rounded-xl border-2 p-4 ${
          enabled ? "border-green-300 bg-green-50" : "border-slate-200 bg-slate-50"
        }`}
      >
        <Bot className={`h-9 w-9 ${enabled ? "text-green-700" : "text-slate-400"}`} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">
            Atendente IA:{" "}
            <span className={enabled ? "text-green-700" : "text-slate-500"}>
              {enabled ? "LIGADA" : "DESLIGADA"}
            </span>
            {enabled && !listaVazia && (
              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                MODO TESTE
              </span>
            )}
            {enabled && listaVazia && (
              <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800">
                SEM DESTINATÁRIOS
              </span>
            )}
          </p>
          <p className="text-xs text-slate-600">
            {!enabled
              ? "Mensagens recebidas são registradas, mas ninguém recebe resposta automática."
              : campoInvalido
                ? "Ninguém recebe resposta: o que está no campo abaixo não é um telefone válido."
                : listaVazia
                  ? "Ninguém recebe resposta: a lista de telefones está vazia."
                  : `Respondendo SÓ aos ${numerosValidos.length} telefone(s) do modo teste abaixo.`}
          </p>
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={isPending}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 ${
            enabled ? "bg-slate-500 hover:bg-slate-600" : "bg-green-600 hover:bg-green-700"
          }`}
        >
          <Power className="h-4 w-4" />
          {enabled ? "Desligar" : "Ligar"}
        </button>
      </div>

      {!webhookConfigured && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          ⚠️ Falta configurar o <strong>webhook da wuzapi</strong> no servidor (env
          WA_WEBHOOK_TOKEN + apontar o webhook da instância). Sem isso as mensagens não chegam
          aqui.
        </div>
      )}

      {/* Modo teste + custo */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Modo teste</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-slate-600">
              Telefones (com DDD) separados por vírgula, <strong>sem espaço dentro do número</strong>
              (use <code>5514999998888</code>, não <code>55 14 99999-8888</code>). A IA responde{" "}
              <strong>só a eles</strong>. Lista vazia = <strong>ninguém recebe resposta</strong>.
            </p>
            <div className="flex gap-2">
              <Input
                value={phones}
                onChange={(e) => setPhones(e.currentTarget.value)}
                placeholder="5514999998888, 5514988887777"
                className="flex-1"
              />
              <Button onClick={savePhones} disabled={isPending}>
                Salvar
              </Button>
            </div>
            {campoInvalido && (
              <p className="rounded border border-red-300 bg-red-50 px-2 py-1.5 text-xs font-semibold text-red-800">
                Nenhum telefone válido aqui — provavelmente há espaço dentro do número. Do jeito
                que está, <strong>ninguém recebe resposta da IA</strong>.
              </p>
            )}
            {!listaVazia && (
              <p className="text-xs text-slate-500">
                Reconhecidos (DDD+número, como o sistema compara): {numerosValidos.join(" · ")}
              </p>
            )}
            {msg && (
              <p className={`text-xs ${msg.startsWith("✓") ? "text-green-700" : "text-red-700"}`}>
                {msg}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Custo (30 dias)</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums text-slate-900">
              US$ {usageCostUsd30d.toFixed(2)}
            </p>
            <p className="text-xs text-slate-500">{usageCount30d} respostas geradas</p>
          </CardContent>
        </Card>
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
