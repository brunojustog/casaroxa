"use client";

/**
 * Motor dos funis guiados (SLICE A do UX-RC1): navegação por `?etapa=` (com o
 * voltar do navegador funcionando), rascunho versionado no aparelho e guardas
 * de etapa. A regra de quais passos existem vem da `BuilderConfig`
 * (src/domain/builder-config.ts) — este arquivo só liga isso ao React.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  builderStorageKey,
  etapaAlcancada,
  etapaValida,
  redirecionamentoDeEtapa,
  type BuilderConfig,
} from "@/domain/builder-config";

export type IrPara = (etapa: string, opts?: { edit?: boolean; replace?: boolean }) => void;

export function useBuilderNav(config: BuilderConfig) {
  const sp = useSearchParams();
  const etapa = etapaValida(config, sp.get("etapa"));
  const editando = sp.get("edit") === "1";
  const primeira = config.passos[0].id;

  const ir = useCallback<IrPara>(
    (destino, opts = {}) => {
      const q = new URLSearchParams();
      if (destino !== primeira) q.set("etapa", destino);
      if (opts.edit) q.set("edit", "1");
      const url = q.toString() ? `?${q}` : window.location.pathname;
      // pushState (e não router.push) mantém o funil sem recarregar a página e
      // deixa o voltar do navegador percorrer as etapas.
      if (opts.replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
      window.scrollTo({ top: 0 });
    },
    [primeira],
  );

  return {
    etapa,
    editando,
    ir,
    alcancada: etapaAlcancada(config, etapa),
    /** Query string crua — para deep links do próprio funil (ex.: `?combo=costela`).
     *  Vem da MESMA assinatura de navegação; não abrir um segundo useSearchParams. */
    params: sp,
  };
}

/** Rascunho do funil no aparelho — nunca guarda nome/telefone/endereço. */
export function useBuilderDraft<T extends { v: number }>(
  config: BuilderConfig,
  vazio: T,
  /** Descarta do rascunho o que não existe mais no catálogo. Use useCallback. */
  sanitizar: (salvo: T) => T,
) {
  const chave = builderStorageKey(config);
  const vazioRef = useRef(vazio);
  /** Hidrata UMA vez por chave — mesmo que `sanitizar` mude a cada render. */
  const hidratou = useRef<string | null>(null);
  const [hyd, setHyd] = useState(false);
  const [st, setSt] = useState<T>(vazio);

  useEffect(() => {
    if (hidratou.current === chave) return;
    hidratou.current = chave;
    let salvo = vazioRef.current;
    try {
      const raw = localStorage.getItem(chave);
      if (raw) {
        const p = JSON.parse(raw) as T;
        if (p && p.v === config.storageVersion) salvo = { ...vazioRef.current, ...p };
      }
    } catch {
      /* sem storage: segue do zero */
    }
    setSt(sanitizar(salvo));
    setHyd(true);
  }, [chave, config.storageVersion, sanitizar]);

  useEffect(() => {
    if (!hyd) return;
    try {
      localStorage.setItem(chave, JSON.stringify(st));
    } catch {
      /* ignora */
    }
  }, [st, hyd, chave]);

  const limpar = useCallback(() => {
    try {
      localStorage.removeItem(chave);
    } catch {
      /* ignora */
    }
  }, [chave]);

  return { hyd, st, setSt, limpar };
}

/** Coloca o cliente de volta no começo se ele caiu numa etapa sem rascunho. */
export function useGuardaDeEtapa(
  config: BuilderConfig,
  etapa: string,
  estado: { hyd: boolean; temAtual: boolean; temPedido: boolean },
  ir: IrPara,
) {
  const { hyd, temAtual, temPedido } = estado;
  useEffect(() => {
    if (!hyd) return;
    const destino = redirecionamentoDeEtapa(config, etapa, { temAtual, temPedido });
    if (destino && destino !== etapa) ir(destino, { replace: true });
  }, [config, etapa, hyd, temAtual, temPedido, ir]);
}
