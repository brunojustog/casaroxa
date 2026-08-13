"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  Lock,
  LockOpen,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  openCashSessionAction,
  addCashMovementAction,
  closeCashSessionAction,
} from "@/server/actions/cash";

type Movement = {
  id: string;
  type: "SANGRIA" | "SUPRIMENTO";
  amount: number;
  reason: string;
  createdAt: Date;
  byName: string | null;
};

type OpenSession = {
  id: string;
  openedAt: Date;
  openedByName: string;
  openingFloat: number;
  cashSales: number;
  suprimentos: number;
  sangrias: number;
  expectedCash: number;
  notes: string | null;
  movements: Movement[];
};

type ClosedSession = {
  id: string;
  openedAt: Date;
  closedAt: Date | null;
  openedByName: string;
  closedByName: string | null;
  openingFloat: number;
  cashSales: number | null;
  expectedCash: number | null;
  countedCash: number | null;
  difference: number | null;
  movementCount: number;
};

const fmtBRL = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    v,
  );

const fmtDateTime = (d: Date | string | null) =>
  d
    ? new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(d))
    : "—";

export function CaixaClient({
  open,
  history,
}: {
  open: OpenSession | null;
  history: ClosedSession[];
}) {
  return (
    <div className="space-y-8">
      {open ? <OpenCaixa session={open} /> : <AbrirCaixa />}
      <Historico sessions={history} />
    </div>
  );
}

// ---------- Abertura ----------

function AbrirCaixa() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [float, setFloat] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  function abrir() {
    const parsed = parseFloat(float.replace(",", "."));
    if (Number.isNaN(parsed) || parsed < 0) {
      setError("Informe um fundo de troco válido (pode ser 0).");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await openCashSessionAction({
        openingFloat: parsed,
        notes: notes || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setFloat("");
      setNotes("");
      router.refresh();
    });
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6 max-w-md">
      <div className="flex items-center gap-2 text-slate-900">
        <LockOpen className="h-5 w-5 text-roxa-700" />
        <h2 className="text-lg font-semibold">Abrir caixa</h2>
      </div>
      <p className="mt-1 text-sm text-slate-500">
        Nenhum caixa aberto. Informe com quanto de troco a gaveta está começando.
      </p>

      <div className="mt-4 space-y-3">
        <div>
          <label className="text-xs font-medium text-slate-600">
            Fundo de troco (R$)
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            value={float}
            onChange={(e) => setFloat(e.target.value)}
            placeholder="Ex.: 100,00"
            className="mt-1"
            autoFocus
          />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">
            Observação (opcional)
          </label>
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ex.: turno da manhã"
            className="mt-1"
            maxLength={200}
          />
        </div>
        {error && (
          <p className="flex items-center gap-1 text-xs text-red-600">
            <AlertCircle className="h-3 w-3" />
            {error}
          </p>
        )}
        <Button onClick={abrir} disabled={pending} className="w-full">
          <LockOpen className="h-4 w-4" />
          {pending ? "Abrindo…" : "Abrir caixa"}
        </Button>
      </div>
    </div>
  );
}

// ---------- Caixa aberto ----------

function OpenCaixa({ session }: { session: OpenSession }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="success">
            <LockOpen className="h-3 w-3" /> Caixa aberto
          </Badge>
          <span className="text-sm text-slate-500">
            desde {fmtDateTime(session.openedAt)} · por {session.openedByName}
          </span>
        </div>
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Fundo de troco" value={fmtBRL(session.openingFloat)} icon={Wallet} />
        <StatCard
          label="Vendas em dinheiro"
          value={fmtBRL(session.cashSales)}
          icon={Banknote}
          tone="info"
        />
        <StatCard
          label="Suprimentos"
          value={fmtBRL(session.suprimentos)}
          icon={ArrowUpCircle}
        />
        <StatCard
          label="Sangrias"
          value={fmtBRL(session.sangrias)}
          icon={ArrowDownCircle}
          tone={session.sangrias > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Esperado na gaveta"
          value={fmtBRL(session.expectedCash)}
          icon={Wallet}
          tone="highlight"
        />
      </div>

      <p className="text-xs text-slate-400">
        Esperado = fundo + vendas em dinheiro + suprimentos − sangrias. Vendas em
        PIX, cartão ou app não entram no dinheiro da gaveta.
      </p>

      <div className="grid gap-5 lg:grid-cols-2">
        <MovementForm sessionId={session.id} />
        <MovementList movements={session.movements} />
      </div>

      <FecharCaixa session={session} />
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "default" | "info" | "warning" | "highlight";
}) {
  const toneClass =
    tone === "highlight"
      ? "border-roxa-200 bg-roxa-50 text-roxa-900"
      : tone === "info"
        ? "border-blue-200 bg-blue-50 text-blue-900"
        : tone === "warning"
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : "border-slate-200 bg-white text-slate-700";
  return (
    <div className={`rounded-lg border ${toneClass} p-3`}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider opacity-70">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <p className="mt-1 text-lg font-bold tabular-nums">{value}</p>
    </div>
  );
}

function MovementForm({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [type, setType] = useState<"SANGRIA" | "SUPRIMENTO">("SANGRIA");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  function add() {
    const parsed = parseFloat(amount.replace(",", "."));
    if (Number.isNaN(parsed) || parsed <= 0) {
      setError("Informe um valor maior que zero.");
      return;
    }
    if (!reason.trim()) {
      setError("Descreva o motivo.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await addCashMovementAction(sessionId, {
        type,
        amount: parsed,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setAmount("");
      setReason("");
      router.refresh();
    });
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-slate-900">
        Registrar movimento
      </h3>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setType("SANGRIA")}
          className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
            type === "SANGRIA"
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          <ArrowDownCircle className="h-4 w-4" /> Sangria (saída)
        </button>
        <button
          type="button"
          onClick={() => setType("SUPRIMENTO")}
          className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
            type === "SUPRIMENTO"
              ? "border-green-300 bg-green-50 text-green-900"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          <ArrowUpCircle className="h-4 w-4" /> Suprimento (entrada)
        </button>
      </div>
      <div className="mt-3 space-y-2">
        <Input
          type="number"
          step="0.01"
          min="0"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Valor (R$)"
        />
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={
            type === "SANGRIA"
              ? "Motivo (ex.: depósito no banco, pagamento)"
              : "Motivo (ex.: reforço de troco)"
          }
          maxLength={200}
        />
        {error && (
          <p className="flex items-center gap-1 text-xs text-red-600">
            <AlertCircle className="h-3 w-3" />
            {error}
          </p>
        )}
        <Button
          onClick={add}
          disabled={pending}
          variant="secondary"
          className="w-full"
        >
          {pending ? "Registrando…" : "Registrar"}
        </Button>
      </div>
    </div>
  );
}

function MovementList({ movements }: { movements: Movement[] }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-slate-900">
        Movimentos do caixa
      </h3>
      {movements.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">
          Nenhuma sangria ou suprimento registrado.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {movements.map((m) => (
            <li key={m.id} className="flex items-center justify-between py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {m.type === "SANGRIA" ? (
                    <ArrowDownCircle className="h-4 w-4 shrink-0 text-amber-600" />
                  ) : (
                    <ArrowUpCircle className="h-4 w-4 shrink-0 text-green-600" />
                  )}
                  <span className="truncate text-sm text-slate-700">
                    {m.reason}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  {fmtDateTime(m.createdAt)}
                  {m.byName ? ` · ${m.byName}` : ""}
                </p>
              </div>
              <span
                className={`shrink-0 tabular-nums text-sm font-semibold ${
                  m.type === "SANGRIA" ? "text-amber-700" : "text-green-700"
                }`}
              >
                {m.type === "SANGRIA" ? "−" : "+"}
                {fmtBRL(m.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FecharCaixa({ session }: { session: OpenSession }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const countedNum = useMemo(() => {
    const p = parseFloat(counted.replace(",", "."));
    return Number.isNaN(p) ? null : p;
  }, [counted]);

  const previewDiff =
    countedNum === null ? null : Math.round((countedNum - session.expectedCash) * 100) / 100;

  function fechar() {
    if (countedNum === null || countedNum < 0) {
      setError("Informe o dinheiro contado na gaveta.");
      return;
    }
    const diffTxt =
      previewDiff === 0
        ? "O valor bate certinho."
        : previewDiff && previewDiff > 0
          ? `Vai registrar SOBRA de ${fmtBRL(previewDiff)}.`
          : `Vai registrar FALTA de ${fmtBRL(Math.abs(previewDiff ?? 0))}.`;
    if (
      !window.confirm(
        `Fechar o caixa?\n\nEsperado: ${fmtBRL(session.expectedCash)}\nContado: ${fmtBRL(countedNum)}\n${diffTxt}\n\nO caixa fica imutável depois de fechado.`,
      )
    )
      return;

    setError(null);
    startTransition(async () => {
      const res = await closeCashSessionAction(session.id, {
        countedCash: countedNum,
        notes: notes || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const d = res.data!;
      const msg =
        d.difference === 0
          ? "Caixa fechado — bateu certinho! 🎉"
          : d.difference > 0
            ? `Caixa fechado com SOBRA de ${fmtBRL(d.difference)}.`
            : `Caixa fechado com FALTA de ${fmtBRL(Math.abs(d.difference))}.`;
      window.alert(msg);
      router.refresh();
    });
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex items-center gap-2 text-slate-900">
        <Lock className="h-5 w-5 text-roxa-700" />
        <h3 className="text-base font-semibold">Fechar caixa</h3>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="text-xs font-medium text-slate-600">
            Dinheiro contado na gaveta (R$)
          </label>
          <Input
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            placeholder="Conte as cédulas e moedas"
            className="mt-1"
          />
          <label className="mt-3 block text-xs font-medium text-slate-600">
            Observação do fechamento (opcional)
          </label>
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ex.: diferença por troco dado a mais"
            className="mt-1"
            maxLength={200}
          />
        </div>

        <div className="rounded-md bg-slate-50 p-3 text-sm">
          <Row label="Esperado na gaveta" value={fmtBRL(session.expectedCash)} />
          <Row
            label="Contado"
            value={countedNum === null ? "—" : fmtBRL(countedNum)}
          />
          <div className="my-2 border-t border-slate-200" />
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Diferença</span>
            {previewDiff === null ? (
              <span className="text-slate-400">—</span>
            ) : previewDiff === 0 ? (
              <Badge tone="success">bate certinho</Badge>
            ) : previewDiff > 0 ? (
              <span className="font-bold tabular-nums text-blue-700">
                +{fmtBRL(previewDiff)} (sobra)
              </span>
            ) : (
              <span className="font-bold tabular-nums text-red-700">
                −{fmtBRL(Math.abs(previewDiff))} (falta)
              </span>
            )}
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-3 flex items-center gap-1 text-xs text-red-600">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}

      <div className="mt-4">
        <Button onClick={fechar} disabled={pending}>
          <Lock className="h-4 w-4" />
          {pending ? "Fechando…" : "Fechar caixa"}
        </Button>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className="text-slate-500">{label}</span>
      <span className="tabular-nums text-slate-800">{value}</span>
    </div>
  );
}

// ---------- Histórico ----------

function Historico({ sessions }: { sessions: ClosedSession[] }) {
  if (sessions.length === 0) return null;
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
        Caixas fechados
      </h2>
      <div className="overflow-hidden rounded-lg border border-slate-200">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Fechado</th>
                <th className="px-3 py-2 text-right font-semibold">Fundo</th>
                <th className="px-3 py-2 text-right font-semibold">
                  Vendas dinheiro
                </th>
                <th className="px-3 py-2 text-right font-semibold">Esperado</th>
                <th className="px-3 py-2 text-right font-semibold">Contado</th>
                <th className="px-3 py-2 text-right font-semibold">Diferença</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2">
                    <p className="text-slate-800">{fmtDateTime(s.closedAt)}</p>
                    <p className="text-xs text-slate-400">
                      {s.closedByName ?? s.openedByName}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {fmtBRL(s.openingFloat)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {s.cashSales === null ? "—" : fmtBRL(s.cashSales)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {s.expectedCash === null ? "—" : fmtBRL(s.expectedCash)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-800">
                    {s.countedCash === null ? "—" : fmtBRL(s.countedCash)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {s.difference === null ? (
                      <span className="text-slate-400">—</span>
                    ) : s.difference === 0 ? (
                      <Badge tone="success">bate</Badge>
                    ) : s.difference > 0 ? (
                      <span className="font-semibold tabular-nums text-blue-700">
                        +{fmtBRL(s.difference)}
                      </span>
                    ) : (
                      <span className="font-semibold tabular-nums text-red-700">
                        −{fmtBRL(Math.abs(s.difference))}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
