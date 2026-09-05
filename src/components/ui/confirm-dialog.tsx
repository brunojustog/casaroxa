"use client";

import * as React from "react";
import { Dialog } from "./dialog";
import { Button } from "./button";
import { Spinner } from "./spinner";

/**
 * ConfirmDialog — construído sobre Dialog (A0 / doc 89). API simples para,
 * futuramente, substituir `window.confirm`. `loading` bloqueia double-submit.
 * NÃO migra os 109 confirms agora — só o primitive.
 */
export interface ConfirmDialogProps {
  open: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  destructive = false,
  loading = false,
  disabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={loading ? () => {} : onCancel}
      title={title}
      description={description}
      destructive={destructive}
      closeOnEscape={!loading}
      closeOnBackdrop={!loading}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={disabled || loading}
            aria-busy={loading}
          >
            {loading ? <Spinner size="sm" decorative /> : null}
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
