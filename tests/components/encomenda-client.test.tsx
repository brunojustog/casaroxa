import { describe, it, expect, vi, beforeEach } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/analytics-events", () => ({ trackLead: vi.fn() }));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    return <img src={src} alt={alt} />;
  },
}));
vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode }) => (
    <a href={props.href}>{props.children}</a>
  ),
}));

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EncomendaClient } from "@/components/public/encomenda/EncomendaClient";
import { normalizeCep } from "@/lib/delivery-area";

const catalog = [
  {
    kind: "PRODUTO" as const,
    id: "p1",
    name: "Costela 1kg",
    description: null,
    imageUrl: null,
    priceCents: 11990,
    category: "COSTELA" as const,
  },
];

let fetchMock: ReturnType<typeof vi.fn>;

function setup(leadHours = 0) {
  render(
    <EncomendaClient
      catalog={catalog}
      leadHours={leadHours}
      deliveryEnabled
      pickupEnabled
      deliveryFee={8}
    />,
  );
}

/** Preenche o mínimo pra enviar uma encomenda com DELIVERY (menos o CEP). */
function preencheDelivery() {
  fireEvent.click(screen.getByRole("button", { name: "Aumentar" }));
  fireEvent.change(screen.getByPlaceholderText("João da Silva"), { target: { value: "Fulano" } });
  fireEvent.change(screen.getByPlaceholderText("(11) 99999-9999"), { target: { value: "14999991234" } });
  fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
  fireEvent.change(screen.getByPlaceholderText("Rua das Flores"), { target: { value: "Rua das Flores" } });
  fireEvent.change(screen.getByPlaceholderText("Centro"), { target: { value: "Centro" } });
}

beforeEach(() => {
  push.mockReset();
  fetchMock = vi.fn(async () => ({ json: async () => ({ ok: true, id: "or-1" }) }));
  vi.stubGlobal("fetch", fetchMock);
});

describe("EncomendaClient (P1) — CEP do delivery", () => {
  it("RED do bug: delivery sem CEP não pode ser enviado (o servidor exige CEP de Jaú)", () => {
    setup();
    preencheDelivery();
    const enviar = screen.getByRole("button", { name: /Enviar encomenda/ }) as HTMLButtonElement;
    expect(enviar.disabled).toBe(true);
  });

  it("RED do bug: o CEP digitado vai no POST de /api/public/order-request", async () => {
    setup();
    preencheDelivery();
    fireEvent.change(screen.getByPlaceholderText("17200-000"), { target: { value: "17201000" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar encomenda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/public/order-request");
    const body = JSON.parse(String(init.body));
    expect(normalizeCep(body.cep)).toBe("17201000");
  });

  it("retirada no local não manda CEP nem exige endereço", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Aumentar" }));
    fireEvent.change(screen.getByPlaceholderText("João da Silva"), { target: { value: "Fulano" } });
    fireEvent.change(screen.getByPlaceholderText("(11) 99999-9999"), { target: { value: "14999991234" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar encomenda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.cep).toBeUndefined();
    expect(body.deliveryMode).toBe("PICKUP");
  });

  it("não duplica a regra territorial no client: CEP de fora passa e quem recusa é o servidor", async () => {
    fetchMock = vi.fn(async () => ({
      json: async () => ({ ok: false, error: "No momento entregamos só em Jaú." }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    setup();
    preencheDelivery();
    fireEvent.change(screen.getByPlaceholderText("17200-000"), { target: { value: "01001000" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar encomenda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(await screen.findByText(/entregamos só em Jaú/)).toBeTruthy();
  });
});

describe("EncomendaClient (P2) — antecedência", () => {
  it("leadHours=0 (valor de produção): não existe restrição → nenhuma copy de antecedência", () => {
    setup(0);
    expect(screen.queryByText(/antecedência/)).toBeNull();
    expect(screen.queryByText(/0h/)).toBeNull();
  });

  it("leadHours=1 → 'pelo menos 1 hora'", () => {
    setup(1);
    expect(screen.getAllByText(/pelo menos 1 hora de antecedência/).length).toBeGreaterThan(0);
  });

  it("leadHours=2 → 'pelo menos 2 horas'", () => {
    setup(2);
    expect(screen.getAllByText(/pelo menos 2 horas de antecedência/).length).toBeGreaterThan(0);
  });

  it("leadHours=48 continua mostrando o valor de negócio", () => {
    setup(48);
    expect(screen.getAllByText(/pelo menos 48 horas de antecedência/).length).toBeGreaterThan(0);
  });
});
