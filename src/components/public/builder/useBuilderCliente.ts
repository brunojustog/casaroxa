"use client";

/**
 * Dados do cliente nos funis guiados (SLICE A do UX-RC1). Só em memória: nome,
 * telefone e endereço NÃO vão pro localStorage. A validação aqui é de
 * preenchimento; quem decide se o CEP é atendido é o servidor.
 */

import { useCallback, useState } from "react";
import { isDeliverableCep } from "@/lib/delivery-area";
import type { BuilderClienteDados } from "@/domain/builder-payload";

export type ClienteCampo = keyof BuilderClienteDados;

export function useBuilderCliente(pickupEnabled: boolean) {
  const [valores, setValores] = useState<BuilderClienteDados>({
    nome: "",
    telefone: "",
    deliveryMode: pickupEnabled ? "PICKUP" : "DELIVERY",
    cep: "",
    rua: "",
    numero: "",
    bairro: "",
    complemento: "",
    referencia: "",
    obs: "",
  });
  const [erros, setErros] = useState<Record<string, string>>({});

  const set = useCallback(<K extends ClienteCampo>(campo: K, valor: BuilderClienteDados[K]) => {
    setValores((p) => ({ ...p, [campo]: valor }));
  }, []);

  const isDelivery = valores.deliveryMode === "DELIVERY";

  /** Devolve os erros (vazio = pode enviar) e já os publica na tela. */
  const validar = useCallback(
    (opts: { slot: string | null; mensagemSlot: string }) => {
      const e: Record<string, string> = {};
      if (!valores.nome.trim()) e.nome = "Informe seu nome.";
      if (valores.telefone.replace(/\D/g, "").length < 10) e.telefone = "Informe o WhatsApp com DDD.";
      if (!opts.slot) e.slot = opts.mensagemSlot;
      if (valores.deliveryMode === "DELIVERY") {
        if (!isDeliverableCep(valores.cep))
          e.cep = "No momento entregamos só em Jaú. Informe um CEP de Jaú ou escolha retirar.";
        if (!valores.rua.trim()) e.rua = "Informe a rua.";
        if (!valores.bairro.trim()) e.bairro = "Informe o bairro.";
      }
      setErros(e);
      return e;
    },
    [valores],
  );

  return { valores, set, erros, setErros, isDelivery, validar };
}

export type BuilderCliente = ReturnType<typeof useBuilderCliente>;
