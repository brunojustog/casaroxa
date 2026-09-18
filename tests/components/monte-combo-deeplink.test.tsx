import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/** Mesma emulação do Next 15 usada nos outros testes do motor. */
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
vi.mock("@/lib/analytics-events", () => ({ trackLead: vi.fn() }));

import { render, screen, waitFor } from "@testing-library/react";
import { MonteSeuComboClient } from "@/components/public/encomenda/MonteSeuComboClient";
import type { FunnelCarne, FunnelData } from "@/app/(site)/encomenda/combos/page";

const carne = (over: Partial<FunnelCarne> & { id: string; name: string }): FunnelCarne => ({
  priceCents: 7990,
  imageUrl: null,
  meta: null,
  available: true,
  popular: false,
  label: over.name,
  sugestao: {},
  comboCents: 11990,
  ...over,
});

function dados(over: Partial<FunnelData> = {}): FunnelData {
  return {
    carnes: {
      costela: [carne({ id: "c1", name: "Costela 1kg", popular: true }), carne({ id: "c2", name: "Costela 500g" })],
      frango: [carne({ id: "f1", name: "Frango Assado Inteiro", comboCents: 9990 })],
      coxa: [],
    },
    lados: { arroz: [], mandioca: [], farofa: [], maionese: [] },
    addons: [],
    portas: { costela: { fotoUrl: "" }, frango: { fotoUrl: "" }, coxa: { fotoUrl: "" } },
    kitchen: { days: [], hoursText: null, foraDoHorario: false },
    deliveryFeeCents: 800,
    pickupEnabled: true,
    deliveryEnabled: true,
    bannerSobremesa: null,
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  push.mockReset();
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
});
afterEach(() => vi.restoreAllMocks());

describe("deep link ?combo= (cards da Home e do Cardápio)", () => {
  it("?combo=costela abre direto na escolha da costela", async () => {
    window.history.replaceState(null, "", "/encomenda/combos?combo=costela");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Qual o tamanho da costela?")).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe("?etapa=carne"));
    const salvo = JSON.parse(localStorage.getItem("casaroxa_monte_combo_v2")!);
    expect(salvo.atual).toMatchObject({ tipo: "costela", carneId: "c1" });
  });

  it("?combo=frango abre direto na escolha do frango", async () => {
    window.history.replaceState(null, "", "/encomenda/combos?combo=frango");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Seu frango")).toBeTruthy();
    const salvo = JSON.parse(localStorage.getItem("casaroxa_monte_combo_v2")!);
    expect(salvo.atual).toMatchObject({ tipo: "frango", carneId: "f1" });
  });

  it("usa replace: o voltar do navegador sai do funil, não cai na vitrine", async () => {
    window.history.replaceState(null, "", "/encomenda/combos?combo=costela");
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findByText("Qual o tamanho da costela?");
    // replaceState não empilha: o histórico não ganhou uma entrada da vitrine
    expect(window.location.search).toBe("?etapa=carne");
  });

  it("valor inválido em ?combo= não faz nada (fica na vitrine)", async () => {
    window.history.replaceState(null, "", "/encomenda/combos?combo=jacare");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Monte seu combo")).toBeTruthy();
    expect(window.location.search).toBe("?combo=jacare");
  });

  it("família indisponível no catálogo não abre o funil no vazio", async () => {
    window.history.replaceState(null, "", "/encomenda/combos?combo=frango");
    const semFrango = dados({
      carnes: { costela: [carne({ id: "c1", name: "Costela 1kg" })], frango: [carne({ id: "f1", name: "Frango", available: false })], coxa: [] },
    });
    render(<MonteSeuComboClient data={semFrango} />);
    expect(await screen.findByText("Monte seu combo")).toBeTruthy();
  });

  it("sem ?combo=, a vitrine continua sendo a primeira tela", async () => {
    window.history.replaceState(null, "", "/encomenda/combos");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Monte seu combo")).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("CTA explícito GANHA de rascunho da OUTRA família (clicou Frango, não volta pra Costela)", async () => {
    localStorage.setItem(
      "casaroxa_monte_combo_v2",
      JSON.stringify({ v: 2, atual: { tipo: "costela", carneId: "c2", escolhas: { arroz: "none" }, reached: 3 }, combos: [], extras: {}, dayId: null, slot: null }),
    );
    window.history.replaceState(null, "", "/encomenda/combos?combo=frango");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Seu frango")).toBeTruthy();
    await waitFor(() => {
      const salvo = JSON.parse(localStorage.getItem("casaroxa_monte_combo_v2")!);
      expect(salvo.atual).toMatchObject({ tipo: "frango", carneId: "f1" });
    });
  });

  it("rascunho da MESMA família é preservado (não zera o progresso de quem voltou)", async () => {
    localStorage.setItem(
      "casaroxa_monte_combo_v2",
      JSON.stringify({ v: 2, atual: { tipo: "costela", carneId: "c2", escolhas: { arroz: "none" }, reached: 3 }, combos: [], extras: {}, dayId: null, slot: null }),
    );
    window.history.replaceState(null, "", "/encomenda/combos?combo=costela");
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findByText("Qual o tamanho da costela?");
    await waitFor(() => {
      const salvo = JSON.parse(localStorage.getItem("casaroxa_monte_combo_v2")!);
      expect(salvo.atual).toMatchObject({ tipo: "costela", carneId: "c2", reached: 3 });
      expect(salvo.atual.escolhas).toEqual({ arroz: "none" });
    });
  });

  it("rascunho velho (carne que saiu do catálogo) é descartado e o deep link ainda abre certo", async () => {
    localStorage.setItem(
      "casaroxa_monte_combo_v2",
      JSON.stringify({ v: 2, atual: { tipo: "costela", carneId: "produto-que-sumiu", escolhas: {}, reached: 4 }, combos: [], extras: {}, dayId: null, slot: null }),
    );
    window.history.replaceState(null, "", "/encomenda/combos?combo=costela");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Qual o tamanho da costela?")).toBeTruthy();
    await waitFor(() => {
      const salvo = JSON.parse(localStorage.getItem("casaroxa_monte_combo_v2")!);
      expect(salvo.atual).toMatchObject({ tipo: "costela", carneId: "c1", reached: 1 });
    });
  });

  it("aba anônima (localStorage bloqueado): o deep link continua abrindo a família certa", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    window.history.replaceState(null, "", "/encomenda/combos?combo=frango");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Seu frango")).toBeTruthy();
    getItem.mockRestore();
  });
});
