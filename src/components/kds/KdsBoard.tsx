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
import {
  DESCRICAO_DA_FONTE,
  ehSuposicao,
  minutosParaEntrega,
  ordenarPorEntrega,
} from "@/domain/entrega-prevista";
import type { Order, SaleProgress, KdsColumn } from "./tipos";
import { DetalheDoPedido } from "./DetalheDoPedido";
import { BotaoDeAvancar } from "./BotaoDeAvancar";
import { executar } from "./executar";
import { ResumoDoPedido } from "./ResumoDoPedido";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";
import { colunasDoPapel, type KdsRole } from "@/domain/kds";
import { fmtTime } from "@/lib/pedido-format";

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
  /** Pedido aberto em tela cheia (id). Guardamos o ID, não o objeto: o polling de 5s troca
   *  os objetos a cada ciclo, e segurar uma cópia congelaria a tela aberta no passado. */
  const [abertoId, setAbertoId] = useState<string | null>(null);
  /** Versão que o servidor dizia estar servindo quando esta página carregou. */
  const buildRef = useRef<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/kds", { cache: "no-store" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error ?? "Erro ao carregar");
        return;
      }
      /**
       * DEPLOY ENQUANTO A TELA ESTÁ ABERTA — o incidente de 04/10.
       *
       * Os botões que gravam no servidor carregam um identificador próprio de cada versão
       * do sistema. Uma tela aberta desde antes do deploy continua mandando o identificador
       * antigo, e o servidor responde que a ação não existe: a cozinha tocou em "Iniciar
       * produção" DUAS HORAS depois do deploy e levou tela de erro, com o pedido parado.
       *
       * Um tablet de parede nunca é fechado, então "é só recarregar" não é solução: ninguém
       * recarrega o que está funcionando até parar de funcionar. Aqui a própria tela percebe
       * que a versão mudou e se recarrega — ela é só leitura, não há nada para perder.
       */
      if (typeof json.build === "string") {
        if (buildRef.current == null) {
          buildRef.current = json.build;
        } else if (buildRef.current !== json.build) {
          window.location.reload();
          return;
        }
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
      const res = await executar(() => setSaleProgressAction(order.id, { progress: "PREPARANDO" }));
      if (!res.ok) {
        window.alert(res.error);
        return;
      }
      void fetchOrders();
    });
  }

  function advance(order: Order) {
    startTransition(async () => {
      const res = await executar(() =>
        order.linked
          ? order.action
            ? advanceOperationalOrderAction({ canonicalId: order.canonicalId, action: order.action })
            : Promise.resolve({ ok: false, error: "Sem ação disponível." } as const)
          : order.nextProgress
            ? setSaleProgressAction(order.id, { progress: order.nextProgress })
            : Promise.resolve({ ok: false, error: "Sem ação disponível." } as const),
      );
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
  // Fila por HORA DE ENTREGA, não por hora de entrada (pedido do Bruno em 04/10): o que sai
  // antes aparece primeiro. A hora e o critério de desempate vêm do domínio, e o desempate
  // estável importa porque a tela recarrega a cada 5s — pedidos trocando de lugar sozinhos
  // fariam a cozinheira perder a linha de onde estava.
  for (const k of Object.keys(byCol)) {
    byCol[k] = ordenarPorEntrega(byCol[k], (o) => new Date(o.entregaEm), (o) => o.id);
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
                      onAbrir={() => setAbertoId(o.id)}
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

      {/* Sempre a versão FRESCA do pedido: procuramos pelo id na lista que o polling acabou
          de trazer. Se o pedido sumir do painel (alguém avançou pelo balcão), a tela fecha
          sozinha em vez de mostrar um estado que já não existe. */}
      {(() => {
        const aberto = abertoId ? orders.find((o) => o.id === abertoId) ?? null : null;
        if (abertoId && !aberto) {
          return <FechaSozinho aoFechar={() => setAbertoId(null)} />;
        }
        if (!aberto) return null;
        const temAcao = aberto.linked ? aberto.action != null : aberto.nextProgress != null;
        const rotulo =
          (aberto.linked ? aberto.actionLabel : null) ??
          COLUMNS.find((c) => c.key === aberto.column)?.nextLabel ??
          "Avançar";
        return (
          <DetalheDoPedido
            order={aberto}
            agora={now}
            rotuloAcao={rotulo}
            temAcao={temAcao}
            aoAvancar={() => {
              advance(aberto);
              setAbertoId(null);
            }}
            aoFechar={() => setAbertoId(null)}
            pendente={pending}
          />
        );
      })()}
    </div>
  );
}

/** Pedido aberto deixou de existir no painel — fecha sem piscar conteúdo velho. */
function FechaSozinho({ aoFechar }: { aoFechar: () => void }) {
  useEffect(() => {
    aoFechar();
  }, [aoFechar]);
  return null;
}

function OrderCard({
  order,
  now,
  fallbackLabel,
  onAdvance,
  onUndo,
  onAbrir,
  pending,
  parede = false,
}: {
  order: Order;
  now: number;
  fallbackLabel: string;
  onAdvance: (order: Order) => void;
  onUndo?: (order: Order) => void;
  onAbrir?: () => void;
  pending: boolean;
  parede?: boolean;
}) {
  // Botão só quando o servidor ofereceu uma ação que ele mesmo aceitaria (nada de botão "sempre negado").
  const hasAction = order.linked ? order.action != null : order.nextProgress != null;
  const label = order.linked ? (order.actionLabel ?? fallbackLabel) : fallbackLabel;

  // Desfazer existe so onde o servidor aceita: Pronto -> Preparando, em venda pura.
  const podeDesfazer = parede && onUndo != null && !order.linked && order.progress === "PRONTO";

  /**
   * DUAS CONTAGENS DE TEMPO, e elas respondem perguntas diferentes:
   *
   *   entrega  — falta quanto para a hora de SAIR. É o que manda na fila.
   *   parado   — há quanto tempo está nesta coluna. Denuncia o pedido esquecido mesmo
   *              quando a hora de entrega ainda está longe.
   *
   * Juntar as duas num número só esconderia um dos dois problemas.
   */
  const entrega = new Date(order.entregaEm);
  const faltam = minutosParaEntrega(entrega, new Date(now));
  const atrasado = faltam < 0;
  const suposicao = ehSuposicao(order.entregaFonte);

  const desde = order.progressUpdatedAt
    ? new Date(order.progressUpdatedAt).getTime()
    : new Date(order.occurredAt).getTime();
  const paradoMin = Math.floor((now - desde) / 60000);

  return (
    <div
      onClick={onAbrir}
      role={onAbrir ? "button" : undefined}
      tabIndex={onAbrir ? 0 : undefined}
      onKeyDown={onAbrir ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onAbrir(); } } : undefined}
      className={`rounded-md border bg-white shadow-sm ${
        atrasado ? "border-2 border-red-400" : "border-slate-300"
      } ${parede ? "p-3" : "p-2"} ${onAbrir ? "cursor-pointer hover:border-roxa-400 hover:shadow" : ""}`}
    >
      {/* HORA DE ENTREGA em primeiro lugar: é a pergunta que a cozinha faz o dia todo.
          O "~" marca hora que o sistema chutou (sem agendamento nem estimativa) — sem ele,
          suposição viraria compromisso aos olhos de quem lê. */}
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span
          className={`font-bold tabular-nums ${atrasado ? "text-red-700" : "text-slate-900"} ${
            parede ? "text-2xl" : "text-base"
          }`}
          title={DESCRICAO_DA_FONTE[order.entregaFonte]}
        >
          {suposicao ? "~" : ""}
          {fmtTime(entrega)}
        </span>
        <span
          className={`font-semibold tabular-nums ${atrasado ? "text-red-700" : "text-slate-500"} ${
            parede ? "text-base" : "text-[11px]"
          }`}
        >
          {atrasado ? `${Math.abs(faltam)} min atrasado` : `faltam ${faltam} min`}
        </span>
      </div>

      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className={`font-mono font-bold text-roxa-900 ${parede ? "text-base" : "text-xs"}`}>
          #{order.number}
        </span>
        <span className={`font-mono tabular-nums text-slate-400 ${parede ? "text-xs" : "text-[10px]"}`}>
          ⏱ parado {paradoMin}m
        </span>
      </div>

      <p className={`mb-1 font-medium text-slate-800 truncate ${parede ? "text-base" : "text-xs"}`}>
        {order.customerName}
      </p>

      <ResumoDoPedido order={order} escala="card" />

      <div className={`mt-1 flex flex-wrap gap-x-2 font-semibold ${parede ? "text-xs" : "text-[10px]"}`}>
        {order.linked && <span className="text-roxa-700">📦 Encomenda</span>}
        {!order.paid && <span className="text-amber-700">⚠ Aguardando pagamento</span>}
        {order.review && (
          <span className="text-amber-800" title={order.review}>
            ⚠ Em revisão — sem ação automática
          </span>
        )}
      </div>

      {hasAction && (
        <div className="mt-2">
          <BotaoDeAvancar
            order={order}
            rotulo={label}
            aoAvancar={() => onAdvance(order)}
            pendente={pending}
            escala={parede ? "parede" : "card"}
          />
        </div>
      )}
      {podeDesfazer && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onUndo!(order); }}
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
