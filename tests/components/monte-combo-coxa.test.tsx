import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * RC3-B — a Coxa como terceira família do MESMO montador.
 *
 * O que estes testes protegem: o funil oferece 4 e 6 unidades e **nunca** o SKU de 2 un
 * (que é à-la-carte), a recheada não existe em superfície nenhuma, e o deep link
 * explícito ganha de um rascunho salvo de outra família.
 */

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

import { render, screen } from "@testing-library/react";
import { MonteSeuComboClient } from "@/components/public/encomenda/MonteSeuComboClient";

type Carne = {
  id: string;
  name: string;
  meta: string | null;
  priceCents: number;
  comboCents: number;
  imageUrl: string | null;
  available: boolean;
  popular?: boolean;
  sugestao: Record<string, string>;
};

const carne = (o: Partial<Carne> & { id: string; name: string }): Carne => ({
  meta: null,
  priceCents: 2690,
  comboCents: 5690,
  imageUrl: null,
  available: true,
  sugestao: {},
  ...o,
});

const dados = (over: Record<string, unknown> = {}) =>
  ({
    carnes: {
      costela: [carne({ id: "c1", name: "Costela 1kg", priceCents: 7990, comboCents: 11990 })],
      frango: [carne({ id: "f1", name: "Frango Assado Inteiro", priceCents: 5490, comboCents: 9990 })],
      coxa: [
        carne({ id: "x4", name: "Coxa e Sobrecoxa — 4 un.", priceCents: 2690, comboCents: 5690, meta: "4 unidades" }),
        carne({ id: "x6", name: "Coxa e Sobrecoxa — 6 un.", priceCents: 3990, comboCents: 6990, meta: "6 unidades" }),
      ],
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
  }) as never;

const irPara = (url: string) => window.history.replaceState(null, "", url);

beforeEach(() => {
  window.localStorage.clear();
  irPara("/encomenda/combos");
});

describe("tela 01 — três famílias", () => {
  it("oferece Costela, Frango e Coxa", async () => {
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Combo Costela")).toBeTruthy();
    expect(screen.getByText("Combo Frango")).toBeTruthy();
    expect(screen.getByText("Combo Coxa e Sobrecoxa")).toBeTruthy();
  });

  it("a Coxa mostra 'A partir de' pelo menor preço de combo (R$ 56,90)", async () => {
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findByText("Combo Coxa e Sobrecoxa");
    expect(screen.getByText("A partir de R$ 56,90")).toBeTruthy();
  });

  it("não existe porta de recheada", async () => {
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findByText("Monte seu combo");
    expect(screen.queryByText(/rechead/i)).toBeNull();
  });
});

describe("deep link ?combo=coxa (RC3-B §10)", () => {
  it("abre a família Coxa com exatamente 4 e 6 unidades", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    expect((await screen.findAllByText("Coxa e Sobrecoxa — 4 un.")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Coxa e Sobrecoxa — 6 un.").length).toBeGreaterThan(0);
  });

  it("o SKU de 2 un NUNCA aparece como escolha do montador", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    expect(screen.queryByText(/2 un\./)).toBeNull();
  });

  it("valor desconhecido em ?combo= não abre o funil no vazio", async () => {
    irPara("/encomenda/combos?combo=recheada");
    render(<MonteSeuComboClient data={dados()} />);
    expect(await screen.findByText("Monte seu combo")).toBeTruthy();
  });

  it("família sem produto disponível não abre o funil", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados({ carnes: { costela: [], frango: [], coxa: [] } })} />);
    expect(await screen.findByText("Monte seu combo")).toBeTruthy();
  });
});

describe("CTA explícito x rascunho salvo (RC3-B §11/§12)", () => {
  const salvar = (tipo: string, carneId: string) =>
    window.localStorage.setItem(
      "casaroxa_monte_combo_v2",
      JSON.stringify({
        v: 2,
        atual: { tipo, carneId, escolhas: {}, reached: 1 },
        combos: [],
        extras: {},
        dayId: null,
        slot: null,
      }),
    );

  it("rascunho de Costela não sobrepõe o clique explícito em Coxa", async () => {
    salvar("costela", "c1");
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    expect((await screen.findAllByText("Coxa e Sobrecoxa — 4 un.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Costela 1kg")).toBeNull();
  });

  it("rascunho de Frango também não sobrepõe", async () => {
    salvar("frango", "f1");
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    expect((await screen.findAllByText("Coxa e Sobrecoxa — 4 un.")).length).toBeGreaterThan(0);
  });

  it("rascunho de Coxa com produto que saiu do catálogo não quebra a tela", async () => {
    salvar("coxa", "id-que-nao-existe-mais");
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    expect((await screen.findAllByText("Coxa e Sobrecoxa — 4 un.")).length).toBeGreaterThan(0);
  });
});

describe("isolamento entre famílias (RC3-B §12)", () => {
  it("entrar pela Coxa não traz carne de Costela nem de Frango", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    expect(screen.queryByText("Costela 1kg")).toBeNull();
    expect(screen.queryByText("Frango Assado Inteiro")).toBeNull();
  });

  it("entrar pelo Frango não traz Coxa", async () => {
    irPara("/encomenda/combos?combo=frango");
    render(<MonteSeuComboClient data={dados()} />);
    await screen.findAllByText("Frango Assado Inteiro");
    expect(screen.queryAllByText(/Coxa e Sobrecoxa/)).toHaveLength(0);
  });
});
