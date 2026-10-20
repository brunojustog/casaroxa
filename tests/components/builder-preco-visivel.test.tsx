import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * RC3-B.1 — o preço que o cliente vê durante a montagem é o que ele pagaria.
 *
 * Antes: o total fixo somava preço de TABELA do que já tinha sido decidido. Montando
 * uma Coxa de 4 un o cliente via R$ 79,70 até a revisão, onde o número virava R$ 56,90.
 * A conta sempre esteve certa; o que estava errado era o que aparecia.
 *
 * Aqui provamos a semântica nova nas TRÊS famílias — não é ajuste de Coxa.
 */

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

import { render, screen, fireEvent } from "@testing-library/react";
import { MonteSeuComboClient } from "@/components/public/encomenda/MonteSeuComboClient";
import { MSC_CARNES, precoCombo, type SideKey } from "@/domain/monte-seu-combo";

const opt = (id: string, name: string, priceCents: number, available = true) => ({
  id,
  name,
  meta: null,
  priceCents,
  imageUrl: null,
  available,
});

const TABELA: Record<string, number> = {
  "Arroz Branco": 1200,
  "Mandioca Cozida com Bacon e Alho 500g": 1590,
  "Farofa da Casa 180g": 700,
  "Farofa da Casa 280g": 1000,
  "Maionese 350g": 1790,
  "Maionese 500g": 2000,
  "Coxa e Sobrecoxa — 4 un.": 2690,
  "Coxa e Sobrecoxa — 6 un.": 3990,
  "Costela 1kg": 7990,
  "Frango Assado Inteiro": 5490,
};

const SUGESTAO_180 = {
  arroz: "a1",
  mandioca: "m1",
  farofa: "f180",
  maionese: "mi350",
};
const SUGESTAO_280 = { ...SUGESTAO_180, farofa: "f280" };

/**
 * O preço de combo vem da TABELA REAL (`MSC_CARNES`), não de um número repetido aqui.
 *
 * Antes esta fixture tinha a própria cópia dos preços, e em 04/10/2026 ela ficou para trás
 * quando o Bruno revisou o combo de coxa (56,90→72,00 e 69,90→86,90): o commit do preço
 * atualizou três arquivos de teste e não este. A suíte de componentes foi para produção
 * vermelha e ninguém viu por 16 dias. Lendo da tabela, a fixture não tem como divergir.
 */
const carne = (id: string, name: string, sugestao: Record<string, string>) => ({
  id,
  name,
  meta: null,
  priceCents: TABELA[name],
  comboCents: MSC_CARNES[name].comboCents,
  imageUrl: null,
  available: true,
  sugestao,
});

/** Preço de combo formatado como a tela mostra — some com número mágico nas expectativas. */
const brl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
const precoDeCombo = (name: string) => brl(MSC_CARNES[name].comboCents);
/** Soma à-la-carte da carne + acompanhamentos padrão daquela carne. */
const avulsoDe = (name: string) =>
  TABELA[name] +
  Object.values(MSC_CARNES[name].padrao)
    .filter((n): n is string => typeof n === "string")
    .reduce((t, n) => t + TABELA[n], 0);
/** Economia = o que a tela mostra como diferença entre avulso e combo. */
const economiaDe = (name: string) => brl(avulsoDe(name) - MSC_CARNES[name].comboCents);

const DADOS = {
  carnes: {
    costela: [carne("c1", "Costela 1kg", SUGESTAO_180)],
    frango: [carne("f1", "Frango Assado Inteiro", SUGESTAO_280)],
    coxa: [
      carne("x4", "Coxa e Sobrecoxa — 4 un.", SUGESTAO_180),
      carne("x6", "Coxa e Sobrecoxa — 6 un.", SUGESTAO_280),
    ],
  },
  lados: {
    arroz: [opt("a1", "Arroz Branco", 1200)],
    mandioca: [opt("m1", "Mandioca Cozida com Bacon e Alho 500g", 1590)],
    farofa: [opt("f180", "Farofa da Casa 180g", 700), opt("f280", "Farofa da Casa 280g", 1000)],
    maionese: [opt("mi350", "Maionese 350g", 1790), opt("mi500", "Maionese 500g", 2000)],
  },
  addons: [],
  portas: { costela: { fotoUrl: "" }, frango: { fotoUrl: "" }, coxa: { fotoUrl: "" } },
  kitchen: { days: [], hoursText: null, foraDoHorario: false },
  deliveryFeeCents: 800,
  pickupEnabled: true,
  deliveryEnabled: true,
  bannerSobremesa: null,
} as never;

const irPara = (url: string) => window.history.replaceState(null, "", url);

/** O número grande do rodapé fixo. */
const totalVisivel = () => {
  const val = document.querySelector('[class*="footer-total"] [class*="val"]');
  return val?.textContent?.trim() ?? "";
};
/** A linha secundária DO RODAPÉ (o aside tem a sua própria). */
const linhaSecundaria = () =>
  document
    .querySelector('[class*="footer-total"] [class*="total-antes"]')
    ?.textContent?.replace(/\s+/g, " ")
    .trim() ?? "";

beforeEach(() => {
  window.localStorage.clear();
  irPara("/encomenda/combos");
});

/** O valor que o SERVIDOR calcularia para a mesma configuração. */
const autoritativo = (carneName: string, lados: Record<SideKey, string | null>) =>
  precoCombo({ carneName, lados, precoDe: (n) => TABELA[n] }).totalCents;

const padrao = (farofa: string): Record<SideKey, string | null> => ({
  arroz: "Arroz Branco",
  mandioca: "Mandioca Cozida com Bacon e Alho 500g",
  farofa,
  maionese: "Maionese 350g",
});

describe("total visível = total pagável, nas três famílias (§3/§8)", () => {
  it.each([
    ["coxa", "Coxa e Sobrecoxa — 4 un.", "Farofa da Casa 180g"],
    ["costela", "Costela 1kg", "Farofa da Casa 180g"],
    ["frango", "Frango Assado Inteiro", "Farofa da Casa 280g"],
  ])("%s: logo após escolher a carne o rodapé já mostra o preço de combo", async (familia, nome, farofa) => {
    const esperado = precoDeCombo(nome);
    irPara(`/encomenda/combos?combo=${familia}`);
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText(nome);
    expect(totalVisivel()).toBe(esperado);
    // e é exatamente o que o servidor calcularia
    expect(`R$ ${(autoritativo(nome, padrao(farofa)) / 100).toFixed(2).replace(".", ",")}`).toBe(esperado);
  });

  it("Coxa 6 un mostra o preço de combo da tabela", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 6 un.");
    fireEvent.click(screen.getAllByText("Coxa e Sobrecoxa — 6 un.")[0]);
    expect(totalVisivel()).toBe(precoDeCombo("Coxa e Sobrecoxa — 6 un."));
  });

  it("a economia acompanha o preço final no rodapé, em UMA linha (§14)", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    expect(linhaSecundaria()).toBe(`Economia ${economiaDe("Coxa e Sobrecoxa — 4 un.")}`);
  });

  it("o resumo lateral (desktop, com espaço) mostra avulso E economia", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    const aside = document.querySelector('[class*="summary-aside"]');
    const txt = (aside?.textContent ?? "").replace(/\s+/g, " ");
    expect(txt).toContain(precoDeCombo("Coxa e Sobrecoxa — 4 un."));
    expect(txt).toContain(`Avulso ${brl(avulsoDe("Coxa e Sobrecoxa — 4 un."))}`);
    expect(txt).toContain(`Economia ${economiaDe("Coxa e Sobrecoxa — 4 un.")}`);
  });

  it("não usa linguagem de promoção (§3)", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    const txt = document.body.textContent ?? "";
    expect(txt).not.toMatch(/OFF|PROMO|imperd|mega desconto/i);
  });
});

describe("estado não elegível (§4)", () => {
  it("tirar um acompanhamento derruba o total para a soma avulsa, na hora", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    expect(totalVisivel()).toBe(precoDeCombo("Coxa e Sobrecoxa — 4 un."));

    // vai direto para a etapa da maionese e escolhe "Não quero"
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Não quero maionese"));

    // 26,90 + 12,00 + 15,90 + 7,00 = 61,80 — a economia some e, no lugar dela, o rodapé
    // passa a explicar o número novo (§4): o slot secundário não fica mais mudo.
    expect(totalVisivel()).toBe("R$ 61,80");
    expect(linhaSecundaria()).toBe("Combo alterado — preços individuais");
    expect(linhaSecundaria()).not.toMatch(/Economia/);
    expect(autoritativo("Coxa e Sobrecoxa — 4 un.", { ...padrao("Farofa da Casa 180g"), maionese: null })).toBe(6180);
  });
});

describe("troca de acompanhamento (§5)", () => {
  it("trocar por uma opção maior atualiza o total na hora: combo + diferença", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Maionese 500g"));

    // combo + a diferença entre as maioneses — derivado, para não envelhecer com o preço
    const comUpgrade = brl(
      MSC_CARNES["Coxa e Sobrecoxa — 4 un."].comboCents + (TABELA["Maionese 500g"] - TABELA["Maionese 350g"]),
    );
    expect(totalVisivel()).toBe(comUpgrade);
    expect(
      autoritativo("Coxa e Sobrecoxa — 4 un.", {
        ...padrao("Farofa da Casa 180g"),
        maionese: "Maionese 500g",
      }),
    ).toBe(MSC_CARNES["Coxa e Sobrecoxa — 4 un."].comboCents + (TABELA["Maionese 500g"] - TABELA["Maionese 350g"]));
  });
});

describe("paridade com a revisão (§11/§12)", () => {
  it("o total do rodapé nas etapas é o MESMO da revisão", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    const naMontagem = totalVisivel();
    irPara("/encomenda/combos?combo=coxa&etapa=revisao");
    window.dispatchEvent(new Event("__navsync"));
    await screen.findByText("Confira seu combo");
    expect(totalVisivel()).toBe(naMontagem);
    expect(naMontagem).toBe(precoDeCombo("Coxa e Sobrecoxa — 4 un."));
  });
});

describe("§4 — explicação quando o combo padrão é alterado", () => {
  const CURTA = "Combo alterado — preços individuais";
  const LONGA = "Ao alterar os itens do combo padrão, cada produto passa a ser calculado pelo preço individual.";

  it("combo padrão intacto: nenhuma explicação — não há o que explicar", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    expect(document.body.textContent).not.toContain(CURTA);
    expect(document.body.textContent).not.toContain(LONGA);
  });

  it("tirou a maionese: o rodapé explica o número novo no lugar da economia", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Não quero maionese"));

    expect(totalVisivel()).toBe("R$ 61,80");
    expect(linhaSecundaria()).toBe(CURTA);
  });

  it("no resumo lateral, onde há espaço, a frase vem inteira", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Não quero maionese"));

    const aside = document.querySelector('[class*="summary-aside"]');
    expect((aside?.textContent ?? "").replace(/\s+/g, " ")).toContain(LONGA);
  });

  it("a explicação é factual: sem alarme, sem culpa, sem falar em perda", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Não quero maionese"));
    const txt = document.body.textContent ?? "";
    expect(txt).not.toMatch(/atenção|aviso|cuidado|perdeu|perda|penalidade|desconto perdido|você perdeu/i);
    expect(document.querySelector("dialog, [role='dialog'], [role='alertdialog']")).toBeNull();
  });

  it("trocar por uma opção maior NÃO é alteração do combo: segue elegível, sem explicação", async () => {
    irPara("/encomenda/combos?combo=coxa");
    render(<MonteSeuComboClient data={DADOS} />);
    await screen.findAllByText("Coxa e Sobrecoxa — 4 un.");
    irPara("/encomenda/combos?combo=coxa&etapa=maionese");
    window.dispatchEvent(new Event("__navsync"));
    fireEvent.click(await screen.findByText("Maionese 500g"));
    expect(totalVisivel()).toBe(
      brl(MSC_CARNES["Coxa e Sobrecoxa — 4 un."].comboCents + (TABELA["Maionese 500g"] - TABELA["Maionese 350g"])),
    );
    expect(document.body.textContent).not.toContain(CURTA);
    expect(document.body.textContent).not.toContain(LONGA);
  });
});
