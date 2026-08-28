"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { OtpLoginDialog } from "./OtpLoginDialog";
import { safeReturnTo } from "@/lib/safe-return-to";

/** Botão "Entrar" + integração com o OtpLoginDialog pra autenticar em
 *  /meus-pedidos sem precisar mostrar o checkout. Se `returnTo` for um path
 *  interno permitido, redireciona pra lá após o login (recuperação de link
 *  legado); senão, apenas atualiza a página atual. */
export function MyOrdersLogin({ returnTo }: { returnTo?: string } = {}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-5 space-y-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-600 px-5 py-3 text-sm font-semibold text-white hover:bg-green-700"
      >
        <MessageCircle className="h-4 w-4" />
        Entrar pelo WhatsApp
      </button>

      <OtpLoginDialog
        open={open}
        onClose={() => setOpen(false)}
        onSuccess={() => {
          setOpen(false);
          if (returnTo) {
            // returnTo validado: só path interno permitido (bloqueia open redirect).
            router.push(safeReturnTo(returnTo));
          } else {
            router.refresh();
          }
        }}
      />
    </div>
  );
}
