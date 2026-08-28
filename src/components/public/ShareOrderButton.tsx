"use client";

/**
 * PAY-09.2 — botão de compartilhar acompanhamento. Chama `/capability/share`
 * (exige acesso atual) que emite um BOOTSTRAP TOKEN one-time e devolve um caminho
 * `/capability/bootstrap?t=...`. NUNCA compartilha a capability longa. Quem abrir o
 * link troca por cookie e é redirecionado pra URL limpa; replay do link é negado.
 */
import { useState } from "react";
import { Share2, Check, AlertCircle } from "lucide-react";

type Props = { resourceType: "SALE" | "ORDER_REQUEST"; resourceId: string };

export function ShareOrderButton({ resourceType, resourceId }: Props) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/public/capability/share", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resourceType, resourceId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError("Não foi possível gerar o link agora.");
        return;
      }
      const full = `${window.location.origin}${data.bootstrapPath}`;
      setLink(full);
      try {
        await navigator.clipboard.writeText(full);
        setCopied(true);
      } catch {
        /* clipboard bloqueado — o link fica visível pra copiar manual */
      }
    } catch {
      setError("Não foi possível gerar o link agora.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={generate}
        disabled={loading}
        className="inline-flex items-center gap-2 rounded-lg border border-roxa-200 bg-white px-4 py-2 text-sm font-semibold text-roxa-800 hover:bg-roxa-50 disabled:opacity-60"
      >
        {copied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
        {loading ? "Gerando link…" : copied ? "Link copiado!" : "Compartilhar acompanhamento"}
      </button>
      {link && (
        <p className="break-all rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          {link}
          <span className="mt-1 block text-[11px] text-slate-400">
            Link de uso único, válido por poucos minutos.
          </span>
        </p>
      )}
      {error && (
        <p className="flex items-center gap-1 text-xs text-red-700">
          <AlertCircle className="h-3.5 w-3.5" /> {error}
        </p>
      )}
    </div>
  );
}
