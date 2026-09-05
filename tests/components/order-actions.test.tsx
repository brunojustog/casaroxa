import { describe, it, expect, vi, beforeEach } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const actionMock = vi.fn();
vi.mock("@/server/actions/operational-orders", () => ({
  advanceOperationalOrderAction: (...a: any[]) => actionMock(...a),
}));

import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@/components/ui/toast";
import { OrderActions } from "@/components/pedidos/OrderActions";
import type { OperationalCapabilities } from "@/domain/operational-capabilities";

const caps = (over: Partial<OperationalCapabilities>): OperationalCapabilities => ({
  primary: "MARK_READY", actions: ["MARK_READY"], terminal: false, blockedByDivergence: false, ...over,
});
function renderBar(c: OperationalCapabilities, variant: "card" | "detail" = "card", canonicalId = "orderRequest:o1") {
  return render(<ToastProvider><OrderActions canonicalId={canonicalId} capabilities={c} variant={variant} /></ToastProvider>);
}

beforeEach(() => { actionMock.mockReset(); refresh.mockReset(); });

describe("OrderActions (B3)", () => {
  it("clica a ação primária → chama o orchestrator com {canonicalId, action}", async () => {
    actionMock.mockResolvedValue({ ok: true, data: {} });
    renderBar(caps({}));
    fireEvent.click(screen.getByRole("button", { name: /Marcar pronto/ }));
    await waitFor(() => expect(actionMock).toHaveBeenCalledWith({ canonicalId: "orderRequest:o1", action: "MARK_READY" }));
  });

  it("double-click bloqueado: enquanto pendente, não chama de novo", async () => {
    let resolve!: (v: any) => void;
    actionMock.mockReturnValue(new Promise((r) => (resolve = r)));
    renderBar(caps({}));
    const btn = screen.getByRole("button", { name: /Marcar pronto/ });
    fireEvent.click(btn);
    fireEvent.click(btn); // segundo clique durante submit
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(true));
    expect(actionMock).toHaveBeenCalledTimes(1);
    resolve({ ok: true, data: {} });
  });

  it("terminal → nenhum botão", () => {
    const { container } = renderBar(caps({ primary: null, actions: [], terminal: true }));
    expect(container.querySelector("button")).toBeNull();
  });

  it("COMPLETE pede ConfirmDialog antes de chamar; confirmar dispara a ação", async () => {
    actionMock.mockResolvedValue({ ok: true, data: {} });
    renderBar(caps({ primary: "COMPLETE", actions: ["COMPLETE"] }));
    fireEvent.click(screen.getByRole("button", { name: /Entregar/ }));
    expect(actionMock).not.toHaveBeenCalled();               // abriu o diálogo, não chamou
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Confirmar entrega/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Entregar$/ }));
    await waitFor(() => expect(actionMock).toHaveBeenCalledWith({ canonicalId: "orderRequest:o1", action: "COMPLETE" }));
  });

  it("erro (stale/conflito) → toast humano + refresh, não quebra", async () => {
    actionMock.mockResolvedValue({ ok: false, error: "A encomenda mudou de estado durante a operação." });
    renderBar(caps({}));
    fireEvent.click(screen.getByRole("button", { name: /Marcar pronto/ }));
    await waitFor(() => expect(screen.getByText(/mudou de estado/)).toBeTruthy());
    expect(refresh).toHaveBeenCalled();
  });

  it("divergência (detail) → mensagem, sem botões de ação", () => {
    renderBar(caps({ primary: null, actions: [], blockedByDivergence: true }), "detail");
    expect(screen.getByText(/inconsistência/i)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
