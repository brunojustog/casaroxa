import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { OrderList } from "@/components/pedidos/OrderList";
import type { OperationalOrderListItem } from "@/server/services/operational-order.service";

function item(over: Partial<OperationalOrderListItem>): OperationalOrderListItem {
  return {
    canonicalId: "sale:s1", displayNumber: "#101", origin: "PDV", status: "RECEBIDO",
    consistency: "OK", divergence: null, paymentStatus: "PENDENTE", fulfillmentAt: null, fulfillmentSource: "none",
    createdAt: new Date("2026-03-15T12:00:00Z"), customer: { id: null, name: "Fulano", phone: null },
    itemCount: 2, totalAmount: 20, deliveryMode: null, links: { saleId: "s1", orderRequestId: null, salesEventId: null },
    ...over,
  };
}

const divergent = item({
  canonicalId: "orderRequest:o1", displayNumber: "ER-9", status: "ENTREGUE", origin: "ENCOMENDA",
  consistency: "DIVERGENT", paymentStatus: "PAGO", links: { saleId: "x", orderRequestId: "o1", salesEventId: null },
});

describe("OrderList (B2) — apresentação", () => {
  it("mostra nº do pedido, status e pagamento humanos (via registry), nunca nomes técnicos", () => {
    render(<OrderList items={[item({}), divergent]} isAdmin />);
    // desktop + mobile renderizam → múltiplas ocorrências
    expect(screen.getAllByText("#101").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ER-9").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Recebido").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Entregue").length).toBeGreaterThan(0);
    expect(screen.getAllByText("A pagar").length).toBeGreaterThan(0);
    // nada de vocabulário técnico
    expect(screen.queryByText(/Sale|OrderRequest|SalesEvent/)).toBeNull();
  });

  it("link do pedido usa rota estrutural /pedidos/<kind>/<id>", () => {
    render(<OrderList items={[item({})]} isAdmin={false} />);
    const links = screen.getAllByRole("link") as HTMLAnchorElement[];
    expect(links.some((a) => a.getAttribute("href") === "/pedidos/sale/s1")).toBe(true);
  });

  it("divergência: ícone só p/ ADMIN (ponto 10)", () => {
    const { rerender } = render(<OrderList items={[divergent]} isAdmin />);
    expect(screen.getAllByLabelText(/Inconsist/).length).toBeGreaterThan(0);
    rerender(<OrderList items={[divergent]} isAdmin={false} />);
    expect(screen.queryByLabelText(/Inconsist/)).toBeNull();
  });
});
