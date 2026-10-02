"use client";

import { useEffect } from "react";

/**
 * Registra o service worker SÓ para o tablet da parede poder ser instalado.
 *
 * O Chrome no Android só oferece "instalar" (e abrir sem barra de endereço) quando acha
 * manifest + ícones + um service worker com handler de fetch. O `/sw.js` do projeto já
 * tem tudo isso; ele só nunca era registrado aqui, porque quem registrava era o
 * `PushOptIn`, que mora no Header — e a parede não tem Header.
 *
 * Isto NÃO pede permissão de notificação: registrar o worker e pedir push são coisas
 * separadas, e a cozinha não precisa da segunda.
 */
export function RegistraSW() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* sem HTTPS, modo privado, navegador antigo — a tela segue funcionando normal */
    });
  }, []);
  return null;
}
