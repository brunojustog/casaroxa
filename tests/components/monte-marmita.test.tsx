import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/** Mesma emulação do Next 15 usada em builder-engine.test.tsx. */
const push = vi.fn();
vi.mock("next/navigation", async () => {
  const React = await import("react");
  return {
    useSearchParams: () => {
      const [, setN] = React.useState(0);
      React.useEffect(() => {
        const h = () => setN((n) => n + 1);
        window.addEventListener("__navsync", h);
        window.addEventListener("popstate", h);
        return () => {
          window.removeEventListener("__navsync", h);
          window.removeEventListener("popstate", h);
        };
      }, []);
      return new URLSearchParams(window.location.search);
    },
    useRouter: () => ({ push }),
  };
});
const trackLead = vi.fn();
vi.mock("@/lib/analytics-events", () => ({ trackLead: (...a: unknown[]) => trackLead(...a) }));

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MonteSuaMarmitaClient } from "@/components/public/encomenda/MonteSuaMarmitaClient";
import type { MarmitaData } from "@/app/(site)/encomenda/marmitas/page";

const SLOT = "2026-09-20T09:00:00-03:00";

const data: MarmitaData = {
  misturas: [
    { id: "m1", name: "Marmita de Costela G", tipo: "costela", label: "Costela", meta: "200 g de costela assada", priceCents: 2800, imageUrl: null, popular: true, available: true },
    { id: "m2", name: "Marmita de Frango G", tipo: "frango", label: "Frango", meta: "¼ de frango assado", priceCents: 2500, imageUrl: null, popular: false, available: true },
  ],
  lados: [
    { key: "arroz", nome: "Arroz", fotoUrl: "/arroz.webp", icone: "arroz" },
    { key: "maionese", nome: "Maionese", fotoUrl: "/maionese.webp", icone: "maionese" },
    { key: "mandioca", nome: "Mandioca com bacon", fotoUrl: "/mandioca.webp", icone: "mandioca" },
    { key: "farofa", nome: "Farofa", fotoUrl: "/farofa.webp", icone: "farofa" },
  ],
  fotoPoteVazio: "/pote-vazio.webp",
  bebidas: [{ key: "cocalata", id: "b1", name: "Coca-Cola Lata 310ml", priceCents: 690, imageUrl: null, icone: "lata" }],
  kitchen: {
    days: [{ id: "2026-09-20-SAB", label: "Sábado, 20/09", meta: "Cozinha 07:00–14:00", slots: [{ value: SLOT, label: "09:00" }] }],
    hoursText: "sábado das 07:00 às 14:00",
    diaLabel: "sábado",
  },
  deliveryFeeCents: 800,
  pickupEnabled: true,
  deliveryEnabled: true,
};

let fetchMock: ReturnType<typeof vi.fn>;

function radio(id: string) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`radio ${id} não existe`);
  return el;
}
function clicar(texto: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: texto }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/encomenda/marmitas");
  localStorage.clear();
  push.mockReset();
  trackLead.mockReset();
  const p = window.history.pushState.bind(window.history);
  const r = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, "pushState").mockImplementation((...a: Parameters<typeof p>) => {
    p(...a);
    window.dispatchEvent(new Event("__navsync"));
  });
  vi.spyOn(window.history, "replaceState").mockImplementation((...a: Parameters<typeof r>) => {
    r(...a);
    window.dispatchEvent(new Event("__navsync"));
  });
  fetchMock = vi.fn(async () => ({ json: async () => ({ ok: true, id: "or-77" }) }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.restoreAllMocks());

describe("Monte a sua Marmita (paridade pós-motor único)", () => {
  it("abre na mistura, com a mais pedida marcada e o horário da cozinha", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    expect(await screen.findByText("Escolha sua mistura")).toBeTruthy();
    expect(screen.getByText("Mais pedida")).toBeTruthy();
    expect(screen.getByText("sábado das 07:00 às 14:00")).toBeTruthy();
    expect((radio("mistura-m1") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Etapa 1 de 6")).toBeTruthy();
  });

  it("caminha mistura → acompanhamentos → revisão mantendo o 'sem X'", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    await screen.findByText("Escolha sua mistura");
    clicar(/Continuar/);
    expect(await screen.findByText("Quer arroz?")).toBeTruthy();
    expect(screen.getByText("Etapa 2 de 6")).toBeTruthy();

    fireEvent.click(radio("lado-arroz-sem"));
    clicar(/Continuar/);
    expect(await screen.findByText("Quer maionese?")).toBeTruthy();
    clicar(/Continuar/);
    expect(await screen.findByText("Quer mandioca com bacon?")).toBeTruthy();
    clicar(/Continuar/);
    expect(await screen.findByText("Quer farofa?")).toBeTruthy();
    clicar(/Continuar/);

    expect(await screen.findByText("Confira sua marmita")).toBeTruthy();
    expect(screen.getByText("Sem arroz")).toBeTruthy();
    expect(screen.getByText("Monte a sua marmita · Etapa 6 de 6")).toBeTruthy();
  });

  it("quantidade na revisão multiplica o total (preço fechado por marmita)", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    await screen.findByText("Escolha sua mistura");
    for (let i = 0; i < 5; i++) clicar(/Continuar/);
    await screen.findByText("Confira sua marmita");
    fireEvent.click(screen.getByRole("button", { name: "Adicionar mais uma" }));
    // total aparece no rodapé e no cartão da revisão
    await waitFor(() => expect(screen.getAllByText("R$ 56,00").length).toBeGreaterThan(0));
    expect(screen.getByText("Total (2 marmitas)")).toBeTruthy();
  });

  it("envia a encomenda com a montagem na observação e dispara o evento de lead", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    await screen.findByText("Escolha sua mistura");
    clicar(/Continuar/);
    await screen.findByText("Quer arroz?");
    fireEvent.click(radio("lado-arroz-sem"));
    for (let i = 0; i < 4; i++) clicar(/Continuar/);
    await screen.findByText("Confira sua marmita");
    clicar(/Adicionar ao pedido/);

    expect(await screen.findByText("Marmita montada!")).toBeTruthy();
    clicar(/Escolher o sábado e finalizar/);
    expect(await screen.findByText("Pra qual sábado?")).toBeTruthy();
    clicar(/Continuar/);

    expect(await screen.findByText("Seus dados")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("João da Silva"), { target: { value: "Fulano" } });
    fireEvent.change(screen.getByPlaceholderText("(14) 99999-9999"), { target: { value: "(14) 99999-1234" } });
    clicar(/Enviar encomenda/);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/public/order-request");
    const body = JSON.parse(String(init.body));
    expect(body.kind).toBe("SEMANAL");
    expect(body.kitchenScheduled).toBe(true);
    expect(body.requestedFor).toBe(SLOT);
    expect(body.deliveryMode).toBe("PICKUP");
    expect(body.cep).toBeUndefined();
    expect(body.items).toEqual([{ productId: "m1", comboId: null, quantity: 1 }]);
    expect(body.notes).toBe("[Monte sua Marmita] 1) 1× Marmita de Costela G: sem arroz");
    // nenhum preço sai do navegador: quem precifica é o servidor
    expect(JSON.stringify(body)).not.toMatch(/priceCents|2800/);
    await waitFor(() => expect(trackLead).toHaveBeenCalledWith("encomenda", 28, "or-77"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/encomenda/or-77"));
  });

  it("entrega sem CEP não passa da validação do funil", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    await screen.findByText("Escolha sua mistura");
    for (let i = 0; i < 5; i++) clicar(/Continuar/);
    await screen.findByText("Confira sua marmita");
    clicar(/Adicionar ao pedido/);
    await screen.findByText("Marmita montada!");
    clicar(/Escolher o sábado e finalizar/);
    await screen.findByText("Pra qual sábado?");
    clicar(/Continuar/);
    await screen.findByText("Seus dados");

    fireEvent.change(screen.getByPlaceholderText("João da Silva"), { target: { value: "Fulano" } });
    fireEvent.change(screen.getByPlaceholderText("(14) 99999-9999"), { target: { value: "(14) 99999-1234" } });
    fireEvent.click(radio("mm-modo-delivery"));
    clicar(/Enviar encomenda/);

    expect(await screen.findByText(/entregamos só em Jaú/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("o rascunho da marmita vive na chave do próprio funil", async () => {
    render(<MonteSuaMarmitaClient data={data} />);
    await screen.findByText("Escolha sua mistura");
    await waitFor(() => expect(localStorage.getItem("casaroxa_monte_marmita_v1")).toBeTruthy());
    expect(localStorage.getItem("casaroxa_monte_combo_v2")).toBeNull();
  });
});
