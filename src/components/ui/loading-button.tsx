"use client";

import * as React from "react";
import { Button, type ButtonProps } from "./button";
import { Spinner } from "./spinner";

/**
 * LoadingButton — Button com estado `loading` (A0 / doc 89). Enquanto `loading`,
 * bloqueia a ação (não dispara onClick) e fica desabilitado → previne double-submit.
 * O Spinner substitui/antecede o conteúdo, mantendo o rótulo acessível.
 */
export interface LoadingButtonProps extends ButtonProps {
  loading?: boolean;
  /** Texto opcional exibido enquanto carrega (senão mantém children). */
  loadingLabel?: string;
}

export const LoadingButton = React.forwardRef<HTMLButtonElement, LoadingButtonProps>(
  ({ loading = false, loadingLabel, disabled, onClick, children, ...rest }, ref) => (
    <Button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      {...rest}
    >
      {loading ? <Spinner size="sm" decorative /> : null}
      {loading && loadingLabel ? loadingLabel : children}
    </Button>
  ),
);
LoadingButton.displayName = "LoadingButton";
