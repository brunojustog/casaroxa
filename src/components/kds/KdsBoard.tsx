"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  Clock,
  ChefHat,
  CheckCircle2,
  Truck,
  AlertCircle,
  ChevronRight,
  RefreshCw,
  Maximize2,
} from "lucide-react";
import { setSaleProgressAction } from "@/server/actions/sales";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";
import type { OperationalAction } from "@/schemas/operational-order.schema";
import { colunasDoPapel, type KdsRole } from "@/domain/kds";

type SaleProgress =
  | "NOVO"
  | "CONFIRMADO"
  | "PREPARANDO"
  | "PRONTO"
  | "SAIU_ENTREGA"
  | "ENTREGUE";

type KdsColumn = Exclude<SaleProgress, "ENTREGUE">;

/**
 * Card do KDS (UX-KDS-02b). O servidor decide coluna e ação:
 *  - venda pura: `column` = progress, `nextProgress` = próxima etapa (setSaleProgressAction);
 *  - vinculada a encomenda: `column`/`action` derivadas do OperationalOrder (OrderRequest.status é a fonte),
 *    executadas pelo orchestrator (`advanceOperationalOrderAction`), com autoridade server-side.
 * Sem ação (`action`/`nextProgress` null) → sem botão. `review` → registro em revisão (nota, sem ação).
 */
type Order = {
  id: string;
  number: number;
  progress: SaleProgress;
  column: KdsColumn;
  linked: boolean;
  canonicalId: string;
  action: OperationalAction | null;
  actionLabel: string | null;
  nextProgress: SaleProgress | null;
  review: string | null;
  progressUpdatedAt: string | null;
  progressEstimateMinutes: number | null;
  occurredAt: string;
  customerName: string;
  notes: string | null;
  paid: boolean;
  items: Array<{ id: string; name: string; quantity: number; notes: string | null }>;
};

const POLL_MS = 5000;

const COLUMNS: Array<{
  key: Exclude<SaleProgress, "ENTREGUE">;
  label: string;
  icon: typeof Clock;
  color: string;
  next: SaleProgress | null;
  nextLabel: string;
}> = [
  {
    key: "NOVO",
    label: "Recebido",
    icon: AlertCircle,
    color: "border-amber-300 bg-amber-50",
    next: "CONFIRMADO",
    nextLabel: "Confirmar",
  },
  {
    key: "CONFIRMADO",
    label: "Confirmado",
    icon: Clock,
    color: "border-blue-300 bg-blue-50",
    next: "PREPARANDO",
    nextLabel: "Iniciar produção",
  },
  {
    key: "PREPARANDO",
    label: "Preparando",
    icon: ChefHat,
    color: "border-orange-300 bg-orange-50",
    next: "PRONTO",
    nextLabel: "Marcar pronto",
  },
  {
    key: "PRONTO",
    label: "Pronto",
    icon: CheckCircle2,
    color: "border-green-300 bg-green-50",
    next: "SAIU_ENTREGA",
    nextLabel: "Saiu pra entrega",
  },
  {
    key: "SAIU_ENTREGA",
    label: "Em entrega",
    icon: Truck,
    color: "border-purple-300 bg-purple-50",
    next: "ENTREGUE",
    nextLabel: "Entregue",
  },
];

/**
 * `role` decide QUAIS colunas aparecem (`colunasDoPapel`, em src/domain/kds.ts). A lista
 * COLUMNS daqui continua sendo so a aparencia de cada coluna — rotulo, icone, cor. Quem
 * pode ver o que mora no dominio, num lugar so.
 *
 * `modo="parede"` e o tablet fixado na parede da cozinha, deitado: as colunas ocupam a
 * tela inteira lado a lado e rolam por dentro (a pagina nao rola), a letra e o botao
 * crescem para alcance de braco, e a tela nao apaga. E a MESMA tela — mesmo polling,
 * mesmos cards, mesmas regras de papel — so com outra escala. Fazer um segundo painel
 * seria a duplicacao que esta semana inteira foi gasta removendo.
 */
export function KdsBoard({ role, modo = "normal" }: { role: KdsRole; modo?: "normal" | "parede" }) {
  const parede = modo === "parede";
  const [orders, setOrders] = useState<Order[]>([]);
  const [now, setNow] = useState<number>(Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/kds", { cache: "no-store" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error ?? "Erro ao carregar");
        return;
      }
      setOrders(json.orders);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro de rede");
    } finally {
      setLoading(false);
    }
  }, []);

  // Polling 5s
  useEffect(() => {
    void fetchOrders();
    pollRef.current = setInterval(() => void fetchOrders(), POLL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchOrders]);

  // Tick "now" a cada 30s pra atualizar tempos decorridos
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  /**
   * Tela cheia de verdade: some a barra de endereco e a barra do Android.
   *
   * Existe ALEM do app instalavel (manifest `display: fullscreen`) porque o caminho do
   * app exige instalar, e isto funciona no primeiro acesso, antes de qualquer coisa. Em
   * app ja instalado a tela nasce cheia e o botao se esconde sozinho.
   *
   * Precisa de um toque do usuario — nenhum navegador deixa a pagina entrar em tela cheia
   * sozinha, e esta e justamente a protecao que impede uma pagina de sequestrar a tela.
   */
  const [cheia, setCheia] = useState(false);
  useEffect(() => {
    if (!parede || typeof document === "undefined") return;
    const sincroniza = () =>
      setCheia(
        document.fullscreenElement != null ||
          window.matchMedia("(display-mode: fullscreen)").matches ||
          window.matchMedia("(display-mode: standalone)").matches,
      );
    sincroniza();
    document.addEventListener("fullscreenchange", sincroniza);
    return () => document.removeEventListener("fullscreenchange", sincroniza);
  }, [parede]);

  async function telaCheia() {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {
      /* navegador que nao suporta ou recusou — o painel segue funcionando com a barra */
    }
  }

  /**
   * Tela acesa no modo parede. Um tablet de bancada apaga sozinho em 1-2 min e ai o painel
   * so serve depois que alguem o acorda com a mao suja. Wake Lock e progressivo: navegador
   * que nao suporta, ou aba em segundo plano, simplesmente ignora — nunca quebra a tela.
   * O lock cai quando a aba perde foco, entao refazemos no `visibilitychange`.
   */
  useEffect(() => {
    if (!parede || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    let vivo = true;
    const pedir = async () => {
      try {
        if (document.visibilityState !== "visible") return;
        lock = await (navigator as Navigator & {
          wakeLock: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
        }).wakeLock.request("screen");
      } catch {
        /* sem permissao, bateria baixa, navegador antigo — o painel segue funcionando */
      }
    };
    void pedir();
    const aoVoltar = () => { if (vivo) void pedir(); };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", aoVoltar);
      void lock?.release().catch(() => {});
    };
  }, [parede]);

  /**
   * Volta o pedido de Pronto para Preparando.
   *
   * O servidor JA permitia (PREPARANDO esta em PROGRESSOS_DA_COZINHA) — so nao havia botao.
   * Nao existe desfazer de "Iniciar producao", e isso nao e esquecimento: voltar para
   * CONFIRMADO seria confirmar, decisao comercial que a cozinha nao tem. O estrago desse
   * toque errado tambem e pequeno: nenhuma mensagem sai quando o pedido entra em producao.
   *
   * ATENCAO: desfazer NAO cancela o WhatsApp de "pedido pronto". O aviso entra numa fila
   * duravel com trava de duplicata por venda (SALE_READY), entao a mensagem ja saiu e
   * marcar pronto de novo nao manda outra. Por isso o botao de pronto pede dois toques.
   */
  function desfazerPronto(order: Order) {
    startTransition(async () => {
      const res = await setSaleProgressAction(order.id, { progress: "PREPARANDO" });
      if (!res.ok) {
        window.alert(res.error);
        return;
      }
      void fetchOrders();
    });
  }

  function advance(order: Order) {
    startTransition(async () => {
      const res = order.linked
        ? order.action
          ? await advanceOperationalOrderAction({ canonicalId: order.canonicalId, action: order.action })
          : ({ ok: false, error: "Sem ação disponível." } as const)
        : order.nextProgress
          ? await setSaleProgressAction(order.id, { progress: order.nextProgress })
          : ({ ok: false, error: "Sem ação disponível." } as const);
      if (!res.ok) {
        window.alert(res.error);
        return;
      }
      void fetchOrders();
    });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <RefreshCw className="h-5 w-5 animate-spin mr-2" />
        Carregando pedidos...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {error}
        <button
          onClick={() => void fetchOrders()}
          className="ml-2 underline"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  // Agrupa pela coluna decidida no servidor (venda pura = progress; vinculada = estado da encomenda)
  const visiveis = colunasDoPapel(role);
  const colunas = COLUMNS.filter((c) => visiveis.includes(c.key));
  // Literal, nunca interpolado: o Tailwind so gera a classe que enxerga escrita no fonte.
  // Montar o nome da classe concatenando o numero compila sem CSS nenhum, e a parede
  // viraria uma coluna so no tablet — falha que nenhum teste de logica pega.
  const COLS_PAREDE =
    colunas.length === 4 ? "min-[720px]:grid-cols-4" : "min-[720px]:grid-cols-5";

  const byCol: Record<string, Order[]> = {};
  for (const col of colunas) byCol[col.key] = [];
  for (const o of orders) {
    const key = o.column ?? o.progress;
    if (byCol[key]) byCol[key].push(o);
  }
  // O contador tem de bater com o que esta na tela. Antes era `orders.length`, que para a
  // cozinha incluiria os pedidos em "Em entrega" — coluna que ela nem ve. Placar que nao
  // corresponde a lista destroi a confianca na tela inteira (mesma regra do /hoje).
  const naTela = Object.values(byCol).reduce((n, lista) => n + lista.length, 0);

  return (
    <div className={parede ? "flex h-dvh flex-col gap-2 p-2" : "space-y-3"}>
      <div className="flex items-center justify-between shrink-0">
        <p className={parede ? "text-base font-semibold text-slate-700" : "text-xs text-slate-500"}>
          {naTela} pedido(s) ativos · atualiza a cada 5s
        </p>
        <div className="flex items-center gap-3">
          {parede && !cheia && (
            <button
              type="button"
              onClick={() => void telaCheia()}
              className="inline-flex items-center gap-1.5 rounded-md border border-roxa-300 bg-white px-3 py-1.5 text-sm font-semibold text-roxa-800 hover:bg-roxa-50"
            >
              <Maximize2 className="h-4 w-4" />
              tela cheia
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchOrders()}
            className={`inline-flex items-center gap-1 text-roxa-700 hover:underline ${
              parede ? "text-sm" : "text-xs"
            }`}
            disabled={pending}
          >
            <RefreshCw className={`${parede ? "h-4 w-4" : "h-3 w-3"} ${pending ? "animate-spin" : ""}`} />
            atualizar
          </button>
        </div>
      </div>

      <div
        className={
          parede
            ? // Parede: as colunas dividem a tela e rolam POR DENTRO — a pagina nunca rola.
              // A partir de 720px (qualquer tablet deitado) todas cabem lado a lado; abaixo
              // disso cai para 2 e depois 1, para o painel nao virar tira ilegivel.
              `min-h-0 flex-1 grid grid-cols-1 min-[480px]:grid-cols-2 gap-2 ${COLS_PAREDE}`
            : `grid grid-cols-1 md:grid-cols-3 gap-3 ${
                colunas.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-5"
              }`
        }
      >
        {colunas.map((col) => {
          const colOrders = byCol[col.key] ?? [];
          const Icon = col.icon;
          return (
            <div
              key={col.key}
              className={`rounded-lg border-2 ${col.color} flex flex-col ${
                parede ? "min-h-0 p-2" : "p-2 min-h-[200px]"
              }`}
            >
              <header className="flex items-center justify-between px-1 py-1 mb-2 shrink-0">
                <div
                  className={`inline-flex items-center gap-1.5 font-semibold text-slate-900 ${
                    parede ? "text-lg" : ""
                  }`}
                >
                  <Icon className={parede ? "h-5 w-5" : "h-4 w-4"} />
                  {col.label}
                </div>
                <span
                  className={`rounded-full bg-white border border-slate-300 tabular-nums ${
                    parede ? "px-2 text-base font-bold" : "px-1.5 text-xs"
                  }`}
                >
                  {colOrders.length}
                </span>
              </header>
              <div className={`space-y-2 flex-1 ${parede ? "min-h-0 overflow-y-auto" : ""}`}>
                {colOrders.length === 0 ? (
                  <p
                    className={`text-slate-400 text-center py-4 ${
                      parede ? "text-sm" : "text-[11px]"
                    }`}
                  >
                    sem pedidos
                  </p>
                ) : (
                  colOrders.map((o) => (
                    <OrderCard
                      key={o.id}
                      order={o}
                      now={now}
                      fallbackLabel={col.nextLabel}
                      onAdvance={advance}
                      onUndo={parede ? desfazerPronto : undefined}
                      pending={pending}
                      parede={parede}
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrderCard({
  order,
  now,
  fallbackLabel,
  onAdvance,
  onUndo,
  pending,
  parede = false,
}: {
  order: Order;
  now: number;
  fallbackLabel: string;
  onAdvance: (order: Order) => void;
  onUndo?: (order: Order) => void;
  pending: boolean;
  parede?: boolean;
}) {
  // Botão só quando o servidor ofereceu uma ação que ele mesmo aceitaria (nada de botão "sempre negado").
  const hasAction = order.linked ? order.action != null : order.nextProgress != null;
  const label = order.linked ? (order.actionLabel ?? fallbackLabel) : fallbackLabel;

  /**
   * "Marcar pronto" FALA COM O CLIENTE: enfileira o WhatsApp de pedido pronto, numa fila
   * duravel com trava de duplicata por venda. Ou seja: o toque errado manda a mensagem
   * cedo, desfazer nao a cancela, e marcar pronto de novo nao manda outra. E a unica acao
   * irreversivel que a cozinha tem na mao — entao ela, e so ela, pede dois toques.
   *
   * "Iniciar producao" segue em um toque: nao manda nada pra ninguem.
   */
  const ehPronto = order.linked ? order.action === "MARK_READY" : order.nextProgress === "PRONTO";
  const [confirmando, setConfirmando] = useState(false);
  useEffect(() => {
    if (!confirmando) return;
    const t = setTimeout(() => setConfirmando(false), 3000);
    return () => clearTimeout(t);
  }, [confirmando]);

  // Desfazer existe so onde o servidor aceita: Pronto -> Preparando, em venda pura.
  const podeDesfazer = parede && onUndo != null && !order.linked && order.progress === "PRONTO";
  const since = order.progressUpdatedAt
    ? new Date(order.progressUpdatedAt).getTime()
    : new Date(order.occurredAt).getTime();
  const elapsedMin = Math.floor((now - since) / 60000);
  const isLate = elapsedMin > 30;

  return (
    <div className={`rounded-md border border-slate-300 bg-white shadow-sm ${parede ? "p-3" : "p-2"}`}>
      <div className="flex items-center justify-between gap-1 mb-1">
        <span className={`font-mono font-bold text-roxa-900 ${parede ? "text-lg" : "text-sm"}`}>
          #{order.number}
        </span>
        <span
          className={`text-[10px] font-mono tabular-nums ${isLate ? "text-red-600 font-bold" : "text-slate-500"}`}
        >
          ⏱ {elapsedMin}m
        </span>
      </div>
      <p className={`font-medium text-slate-800 truncate ${parede ? "text-base" : "text-xs"}`}>
        {order.customerName}
      </p>
      <ul className={`mt-1 space-y-0.5 text-slate-700 ${parede ? "text-sm" : "text-[11px]"}`}>
        {order.items.map((it) => (
          <li key={it.id}>
            <span className="font-bold">
              {it.quantity % 1 === 0 ? it.quantity : it.quantity.toFixed(2)}×
            </span>{" "}
            {it.name}
            {it.notes && (
              <span className="block ml-3 text-[10px] italic text-slate-500">
                📝 {it.notes}
              </span>
            )}
          </li>
        ))}
      </ul>
      {order.notes && (
        <p className="mt-1 text-[10px] italic text-slate-500 border-t border-slate-100 pt-1">
          📝 {order.notes}
        </p>
      )}
      {!order.paid && (
        <p className="mt-1 text-[10px] font-semibold text-amber-700">
          ⚠ Aguardando pagamento
        </p>
      )}
      {order.linked && (
        <p className="mt-1 text-[10px] font-semibold text-roxa-700">📦 Encomenda</p>
      )}
      {order.review && (
        <p
          className="mt-1 text-[10px] text-amber-800 border-t border-amber-100 pt-1"
          title={order.review}
        >
          ⚠ Em revisão — sem ação automática
        </p>
      )}
      {hasAction && (
        <button
          type="button"
          onClick={() => {
            if (ehPronto && !confirmando) {
              setConfirmando(true);
              return;
            }
            setConfirmando(false);
            onAdvance(order);
          }}
          disabled={pending}
          className={`mt-2 inline-flex w-full items-center justify-center gap-1 rounded-md font-semibold text-white disabled:opacity-50 ${
            confirmando ? "bg-amber-600 hover:bg-amber-700" : "bg-roxa-700 hover:bg-roxa-800"
          } ${parede ? "px-3 py-3 text-base" : "px-2 py-1 text-[11px]"}`}
        >
          {confirmando ? "Confirmar pronto?" : label}
          <ChevronRight className={parede ? "h-5 w-5" : "h-3 w-3"} />
        </button>
      )}
      {podeDesfazer && (
        <button
          type="button"
          onClick={() => onUndo!(order)}
          disabled={pending}
          title="Voltar para Preparando (nao cancela o aviso ja enviado ao cliente)"
          className="mt-1 inline-flex w-full items-center justify-center gap-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          ↩ voltar pra Preparando
        </button>
      )}
    </div>
  );
}
