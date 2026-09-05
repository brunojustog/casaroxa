"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Toast — sistema global consistente (A0 / doc 89). Provider único, fila com limite,
 * dismiss + auto-dismiss configurável, região `aria-live` acessível, mobile-friendly,
 * não bloqueia interação. Sem lib externa. A lógica de fila é pura (testável em node);
 * o viewport/aria fica na camada de render (testado com happy-dom + fake timers).
 */
export type ToastType = "success" | "error" | "warning" | "info";
export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  duration: number | null; // ms; null = não auto-dismiss
}

export const TOAST_MAX = 4;

// ---- lógica pura (testável sem DOM) ----
export function addToast(list: ToastItem[], t: ToastItem, max = TOAST_MAX): ToastItem[] {
  const next = [...list, t];
  return next.length > max ? next.slice(next.length - max) : next; // descarta os mais antigos
}
export function removeToast(list: ToastItem[], id: string): ToastItem[] {
  return list.filter((x) => x.id !== id);
}

const TONE: Record<ToastType, string> = {
  success: "border-green-200 bg-green-50 text-green-900",
  error: "border-red-200 bg-red-50 text-red-900",
  warning: "border-yellow-200 bg-yellow-50 text-yellow-900",
  info: "border-blue-200 bg-blue-50 text-blue-900",
};

type PushOpts = { duration?: number | null };
interface ToastApi {
  toast: (type: ToastType, message: string, opts?: PushOpts) => string;
  success: (message: string, opts?: PushOpts) => string;
  error: (message: string, opts?: PushOpts) => string;
  warning: (message: string, opts?: PushOpts) => string;
  info: (message: string, opts?: PushOpts) => string;
  dismiss: (id: string) => void;
}

const ToastCtx = React.createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = React.useContext(ToastCtx);
  if (!ctx) throw new Error("useToast precisa de <ToastProvider> na árvore.");
  return ctx;
}

let seq = 0;

export function ToastProvider({ children, max = TOAST_MAX }: { children: React.ReactNode; max?: number }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const timers = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = React.useCallback((id: string) => {
    setItems((l) => removeToast(l, id));
    const t = timers.current.get(id);
    if (t) {
      clearTimeout(t);
      timers.current.delete(id);
    }
  }, []);

  const push = React.useCallback(
    (type: ToastType, message: string, opts?: PushOpts) => {
      const id = `t${++seq}`;
      const duration = opts?.duration === undefined ? 4000 : opts.duration;
      setItems((l) => addToast(l, { id, type, message, duration }, max));
      if (duration != null) {
        const to = setTimeout(() => dismiss(id), duration);
        timers.current.set(id, to);
      }
      return id;
    },
    [dismiss, max],
  );

  React.useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
      map.clear();
    };
  }, []);

  const api = React.useMemo<ToastApi>(
    () => ({
      toast: push,
      success: (m, o) => push("success", m, o),
      error: (m, o) => push("error", m, o),
      warning: (m, o) => push("warning", m, o),
      info: (m, o) => push("info", m, o),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-md",
              TONE[t.type],
            )}
          >
            <span className="flex-1">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dispensar"
              className="grid h-6 w-6 shrink-0 place-items-center rounded hover:bg-black/5 focus:outline-none focus:ring-2 focus:ring-roxa-500"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
