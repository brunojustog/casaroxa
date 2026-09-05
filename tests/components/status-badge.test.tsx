import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusBadge, resolveStatus } from "@/components/ui/status-badge";
import { SALE_STATUS, ORDER_REQUEST_STATUS } from "@/lib/status-registry";

describe("StatusBadge", () => {
  it("resolveStatus: valor conhecido → label + tone do registry", () => {
    expect(resolveStatus(SALE_STATUS, "CONCLUIDA")).toEqual({ label: "Concluída", tone: "success" });
    expect(resolveStatus(ORDER_REQUEST_STATUS, "PENDENTE")).toEqual({ label: "Pendente", tone: "warning" });
  });
  it("resolveStatus: desconhecido não-nulo → usa o valor como label, tone neutral (fallback tone)", () => {
    const r = resolveStatus(SALE_STATUS, "FOO");
    expect(r.label).toBe("FOO");
    expect(r.tone).toBe("neutral");
  });
  it("resolveStatus: null/undefined/'' → fallback —/neutral", () => {
    expect(resolveStatus(SALE_STATUS, null)).toEqual({ label: "—", tone: "neutral" });
    expect(resolveStatus(SALE_STATUS, undefined)).toEqual({ label: "—", tone: "neutral" });
    expect(resolveStatus(SALE_STATUS, "")).toEqual({ label: "—", tone: "neutral" });
  });
  it("renderiza label resolvido via registry", () => {
    render(<StatusBadge registry={SALE_STATUS} value="ABERTA" />);
    expect(screen.getByText("Aberta")).toBeTruthy();
  });
  it("renderiza apresentação direta (label/tone) sem registry", () => {
    render(<StatusBadge label="Personalizado" tone="danger" />);
    expect(screen.getByText("Personalizado")).toBeTruthy();
  });
  it("valor desconhecido cai no fallback visível", () => {
    render(<StatusBadge registry={SALE_STATUS} value={null} />);
    expect(screen.getByText("—")).toBeTruthy();
  });
});
