"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { deleteRaffleCampaignAction } from "@/server/actions/raffles";

export function RaffleCampaignDelete({ id, raffleCount }: { id: string; raffleCount: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function remove() {
    const msg =
      raffleCount > 0
        ? `Excluir esta campanha? As ${raffleCount} rifa(s) vinculada(s) NÃO são apagadas — voltam a ser avulsas.`
        : "Excluir esta campanha?";
    if (!window.confirm(msg)) return;
    startTransition(async () => {
      const res = await deleteRaffleCampaignAction(id);
      if (!res.ok) {
        window.alert(res.error);
        return;
      }
      router.push("/sorteios/campanhas");
      router.refresh();
    });
  }

  return (
    <div className="flex items-center justify-between rounded-lg border border-red-100 bg-red-50/50 p-3">
      <span className="text-xs text-slate-600">
        Excluir a campanha não apaga as rifas — elas voltam a ser avulsas.
      </span>
      <button
        type="button"
        onClick={remove}
        disabled={pending}
        className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
      >
        <Trash2 className="h-3.5 w-3.5" /> {pending ? "Excluindo…" : "Excluir campanha"}
      </button>
    </div>
  );
}
