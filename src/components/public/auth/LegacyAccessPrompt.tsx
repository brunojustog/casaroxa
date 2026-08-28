import { Lock } from "lucide-react";
import { MyOrdersLogin } from "@/components/public/auth/MyOrdersLogin";

/**
 * PAY-09.2 (Opção A) — tela de recuperação de link legado. Aparece quando um
 * visitante SEM sessão e SEM capability abre um `/pedido/[id]` ou `/encomenda/[id]`
 * antigo. NÃO revela se o recurso existe: mostra sempre o mesmo convite a entrar
 * pelo WhatsApp (OTP) e, após autenticar como dono, redireciona de volta
 * (`returnTo` validado). Só o dono legítimo passa depois; terceiro/inexistente → 404.
 */
export function LegacyAccessPrompt({ kind, returnTo }: { kind: "pedido" | "encomenda"; returnTo: string }) {
  const label = kind === "pedido" ? "pedido" : "encomenda";
  return (
    <div className="mx-auto max-w-md py-10">
      <div className="rounded-xl border border-roxa-100 bg-white p-6 shadow-sm text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-roxa-100 text-roxa-700">
          <Lock className="h-5 w-5" />
        </div>
        <h1 className="mt-3 font-serif text-2xl font-bold text-roxa-900">
          Confirme que é você
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Para acompanhar seu {label} com segurança, entre com o número de WhatsApp
          usado no pedido. É rápido — enviamos um código pra confirmar.
        </p>
        <MyOrdersLogin returnTo={returnTo} />
        <p className="mt-4 text-[11px] text-slate-400">
          Links antigos agora pedem essa confirmação para proteger seus dados.
        </p>
      </div>
    </div>
  );
}
