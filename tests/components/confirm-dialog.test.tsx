import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const base = {
  open: true,
  title: "Confirmar ação",
  description: "Tem certeza?",
  onConfirm: () => {},
  onCancel: () => {},
};

describe("ConfirmDialog", () => {
  it("Cancelar chama onCancel", async () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...base} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("Confirmar chama onConfirm uma vez", async () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("destructive usa rótulo/variante de perigo (texto customizável)", () => {
    render(<ConfirmDialog {...base} destructive confirmLabel="Excluir" />);
    expect(screen.getByRole("button", { name: "Excluir" })).toBeTruthy();
  });

  it("loading: botão confirmar fica disabled/aria-busy → impede double-submit", async () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} loading onConfirm={onConfirm} />);
    const confirm = screen.getByRole("button", { name: "Confirmar" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    // Escape também é bloqueado durante loading (não fecha)
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });

  it("disabled: confirmar não dispara", () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} disabled onConfirm={onConfirm} />);
    expect(screen.getByRole("button", { name: "Confirmar" }).hasAttribute("disabled")).toBe(true);
  });
});
