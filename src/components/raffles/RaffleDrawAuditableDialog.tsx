"use client";

import { useEffect, useState } from "react";
import { Landmark, Trophy, X, ShieldCheck } from "lucide-react";
import { drawNextPrizeAuditableAction } from "@/server/actions/raffles";

type Result = {
  prizePosition: number;
  prizeDescription: string;
  winnerNumber: number;
  customerName: string;
  customerPhone: string;
  isFinalPrize: boolean;
  federalContest?: string | null;
  federalPrize?: string | null;
  baseCandidate?: number;
};

type Phase = "form" | "drawing" | "done" | "error";

/**
 * Sorteio AUDITÁVEL pela Loteria Federal. O admin informa o concurso e o bilhete do prêmio da
 * Federal correspondente ao lugar sendo sorteado (modelo A). O servidor deriva o vencedor por
 * função pura — nada é escolhido na mão.
 */
export function RaffleDrawAuditableDialog({
  open,
  raffleId,
  drawDigits,
  nextPrize,
  onClose,
  onDone,
}: {
  open: boolean;
  raffleId: string;
  drawDigits: number;
  nextPrize: { position: number; description: string } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("form");
  const [contest, setContest] = useState("");
  const [federalPrize, setFederalPrize] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPhase("form");
      setContest("");
      setFederalPrize("");
      setResult(null);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPhase("drawing");
    setError(null);
    const res = await drawNextPrizeAuditableAction(raffleId, {
      federalContest: contest,
      federalPrize,
    }).catch((err) => ({ ok: false as const, error: err instanceof Error ? err.message : "Erro de rede" }));
    if (!res.ok) {
      setError(res.error);
      setPhase("error");
      return;
    }
    setResult(res.data ?? null);
    setPhase("done");
  }

  const posLabel = nextPrize ? `${nextPrize.position}º lugar` : "próximo prêmio";
  const digits = federalPrize.replace(/\D/g, "");
  const tail = digits.slice(-drawDigits);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-xl bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="inline-flex items-center gap-2 font-serif text-lg font-semibold text-slate-900">
            <Landmark className="h-5 w-5 text-roxa-600" /> Sortear pela Loteria Federal
          </h3>
          {(phase === "form" || phase === "done" || phase === "error") && (
            <button
              type="button"
              onClick={() => {
                onClose();
                if (phase === "done") onDone();
              }}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </header>

        <div className="p-5">
          {nextPrize && (
            <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              🎁 <strong>{posLabel}</strong> — {nextPrize.description}
            </div>
          )}

          {phase === "form" && (
            <form onSubmit={submit} className="space-y-4">
              <div className="flex items-start gap-2 rounded-md bg-roxa-50 px-3 py-2 text-xs text-roxa-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 flex-none text-roxa-600" />
                <span>
                  Informe o resultado oficial da extração. Para o <strong>{posLabel}</strong>, use o{" "}
                  <strong>{nextPrize?.position ?? 1}º prêmio</strong> da Loteria Federal. Usamos os{" "}
                  <strong>{drawDigits}</strong> últimos dígitos.
                </span>
              </div>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Concurso da Loteria Federal</span>
                <input
                  value={contest}
                  onChange={(e) => setContest(e.target.value)}
                  placeholder="ex.: 5947"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">
                  {nextPrize?.position ?? 1}º prêmio (bilhete completo)
                </span>
                <input
                  value={federalPrize}
                  onChange={(e) => setFederalPrize(e.target.value)}
                  inputMode="numeric"
                  placeholder="ex.: 74147"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  required
                />
                {tail.length === drawDigits && (
                  <span className="mt-1 block text-xs text-slate-500">
                    Últimos {drawDigits} dígitos: <strong className="font-mono text-roxa-700">{tail}</strong>
                  </span>
                )}
              </label>
              <button
                type="submit"
                className="w-full rounded-md bg-roxa-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-roxa-800"
              >
                Apurar ganhador
              </button>
            </form>
          )}

          {phase === "drawing" && (
            <p className="py-8 text-center text-sm text-slate-500">Apurando pela Loteria Federal…</p>
          )}

          {phase === "error" && (
            <div className="space-y-3 py-2 text-center">
              <p className="font-medium text-red-700">Não foi possível apurar</p>
              <p className="text-sm text-slate-600">{error}</p>
              <button
                type="button"
                onClick={() => setPhase("form")}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm"
              >
                Corrigir e tentar de novo
              </button>
            </div>
          )}

          {phase === "done" && result && (
            <div className="space-y-4 text-center">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">
                  Concurso {result.federalContest} · 1º/prêmio {result.federalPrize}
                </p>
                <p className="mt-1 text-sm text-slate-600">Número sorteado</p>
                <div
                  className="mx-auto mt-1 grid h-24 w-24 place-items-center rounded-2xl border-4 border-amber-400 bg-amber-50 shadow-[0_0_50px_-12px_rgba(251,191,36,0.7)]"
                >
                  <span className="font-serif text-5xl font-bold tabular-nums text-amber-700">
                    {result.winnerNumber}
                  </span>
                </div>
              </div>
              <div>
                <p className="inline-flex items-center gap-1.5 font-serif text-xl font-bold text-roxa-900">
                  <Trophy className="h-5 w-5 text-amber-500" /> {result.customerName}
                </p>
                <p className="text-xs text-slate-500">
                  {result.isFinalPrize
                    ? "Último prêmio! Sorteio concluído."
                    : "Ganhador notificado por WhatsApp. Sortear o próximo prêmio quando quiser."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDone();
                }}
                className="inline-flex rounded-md bg-roxa-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-roxa-800"
              >
                Fechar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
