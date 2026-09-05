import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import * as React from "react";
import { ToastProvider, useToast, addToast, removeToast, TOAST_MAX, type ToastItem } from "@/components/ui/toast";

function mk(id: string): ToastItem { return { id, type: "info", message: id, duration: null }; }

function Harness() {
  const t = useToast();
  return (
    <div>
      <button onClick={() => t.success("sucesso!")}>ok</button>
      <button onClick={() => t.error("erro!", { duration: null })}>err</button>
      <button onClick={() => t.info("auto-msg", { duration: 1000 })}>auto</button>
      <button onClick={() => { t.info("a"); t.info("b"); t.info("c"); }}>tres</button>
    </div>
  );
}

describe("Toast — lógica pura", () => {
  it("addToast respeita o limite (descarta os mais antigos)", () => {
    let list: ToastItem[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) list = addToast(list, mk(id), 3);
    expect(list.map((x) => x.id)).toEqual(["c", "d", "e"]);
  });
  it("removeToast remove por id", () => {
    const list = [mk("a"), mk("b")];
    expect(removeToast(list, "a").map((x) => x.id)).toEqual(["b"]);
  });
  it("TOAST_MAX default é 4", () => { expect(TOAST_MAX).toBe(4); });
});

describe("Toast — DOM/acessibilidade", () => {
  it("região é role=status aria-live=polite", () => {
    render(<ToastProvider><Harness /></ToastProvider>);
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
  });

  it("success/error renderizam mensagem; dismiss remove", () => {
    render(<ToastProvider><Harness /></ToastProvider>);
    fireEvent.click(screen.getByText("ok"));
    expect(screen.getByText("sucesso!")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Dispensar"));
    expect(screen.queryByText("sucesso!")).toBeNull();
  });

  it("auto-dismiss com fake timers (sem sleep real)", () => {
    vi.useFakeTimers();
    try {
      render(<ToastProvider><Harness /></ToastProvider>);
      fireEvent.click(screen.getByText("auto"));
      expect(screen.getByText("auto-msg")).toBeTruthy();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(screen.queryByText("auto-msg")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("limite/fila: max=2 → só 2 visíveis (mais antigo descartado)", () => {
    render(<ToastProvider max={2}><Harness /></ToastProvider>);
    fireEvent.click(screen.getByText("tres"));
    expect(screen.queryByText("a")).toBeNull(); // descartado
    expect(screen.getByText("b")).toBeTruthy();
    expect(screen.getByText("c")).toBeTruthy();
  });
});
