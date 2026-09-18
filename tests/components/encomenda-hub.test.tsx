import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * HUB `/encomenda` (RC3-A §4/§5/§12/§13/§27/§29).
 *
 * A página é um Server Component assíncrono: aqui a gente chama a função, renderiza o
 * JSX que ela devolve e confere o CONTRATO — quatro portas, nenhum catálogo de produto,
 * a ponte factual para o Empório e o redirect do link legado `?ponto=`.
 */

vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode } & Record<string, unknown>) => {
    const { href, children, ...rest } = props;
    return (
      <a href={href} {...(rest as Record<string, string>)}>
        {children}
      </a>
    );
  },
}));

const redirecionou = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    redirecionou(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

const settingsRow = { orderLeadTimeHours: 0 };
vi.mock("@/lib/prisma", () => ({
  prisma: {
    settings: {
      findUnique: async () => ({
        kitchenHours: { SAB: { open: "07:00", close: "14:00" } },
        kitchenScheduleEnabled: true,
        kitchenSlotStepMinutes: 30,
        kitchenScheduleWeeksAhead: 4,
        kitchenCutoffHours: 0,
        orderLeadTimeHours: settingsRow.orderLeadTimeHours,
      }),
    },
    pickupPoint: { findMany: async () => [] },
  },
}));

const item = (
  name: string,
  category: string,
  requiresKitchen = true,
  availableDays: string | null = null,
) => ({
  id: `id-${name}`,
  slug: null,
  kind: "PRODUTO" as const,
  name,
  description: null,
  price: 10,
  imageUrl: null,
  portionLabel: null,
  category,
  subcategory: null,
  ingredientsPublic: null,
  gallery: [],
  youtubeUrl: null,
  savings: null,
  topPick: false,
  sobEncomenda: false,
  requiresKitchen,
  availableDays,
});

const menu = [
  { category: "COSTELA", label: "Costela", coverImageUrl: null, items: [item("Costela 1kg", "COSTELA")] },
  {
    category: "FRANGO",
    label: "Frango",
    coverImageUrl: null,
    items: [item("Marmita de Frango G", "FRANGO", true, "SAB")],
  },
  {
    category: "CONGELADOS",
    label: "Congelados",
    coverImageUrl: null,
    items: [item("Coxinha (congelada)", "CONGELADOS", false)],
  },
];

vi.mock("@/server/services/public-menu.service", () => ({
  getPublicMenu: async () => menu,
  getSiteSettings: async () => ({
    whatsappNumber: "5514999999999",
    deliveryEnabled: true,
    pickupEnabled: true,
    deliveryFee: 8,
  }),
}));

import { render, screen } from "@testing-library/react";
import EncomendaHubPage from "@/app/(site)/encomenda/page";

const renderHub = async (sp: Record<string, string> = {}) => {
  const jsx = await EncomendaHubPage({ searchParams: Promise.resolve(sp) });
  render(jsx);
};

beforeEach(() => {
  redirecionou.mockClear();
  settingsRow.orderLeadTimeHours = 0;
});

describe("Hub /encomenda — as quatro portas", () => {
  it("pergunta uma coisa só, num H1", async () => {
    await renderHub();
    const h1 = screen.getAllByRole("heading", { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0].textContent).toContain("O que você quer encomendar?");
  });

  it("oferece exatamente as quatro portas, nos destinos certos", async () => {
    await renderHub();
    const portas = document.querySelectorAll<HTMLAnchorElement>(
      '[data-umami-event="encomenda_hub_click"]',
    );
    expect(portas).toHaveLength(4);
    expect([...portas].map((p) => p.getAttribute("href"))).toEqual([
      "/encomenda/combos",
      "/encomenda/marmitas",
      "/encomenda/assados",
      "#evento",
    ]);
    expect([...portas].map((p) => p.getAttribute("data-umami-event-destino"))).toEqual([
      "combo",
      "marmita",
      "assados",
      "evento",
    ]);
  });

  it("cada porta diz para que serve — não são quatro cards idênticos", async () => {
    await renderHub();
    const portas = document.querySelectorAll('[data-umami-event="encomenda_hub_click"]');
    const textos = [...portas].map((p) => p.textContent ?? "");
    expect(new Set(textos).size).toBe(4);
    expect(textos.every((t) => t.trim().length > 30)).toBe(true);
  });

  it("um clique emite um evento só (o atributo mora no link, não em filhos)", async () => {
    await renderHub();
    expect(document.querySelectorAll("[data-umami-event]").length).toBe(
      document.querySelectorAll('[data-umami-event="encomenda_hub_click"]').length +
        document.querySelectorAll('[data-umami-event="pedido_evento_whatsapp"]').length,
    );
  });

  it("o aviso de dia da marmita vem dos dados da cozinha, não escrito na mão", async () => {
    await renderHub();
    expect(screen.getByText("Sai sábado")).toBeTruthy();
  });
});

describe("Hub /encomenda — não é um segundo catálogo", () => {
  it("nenhum produto do catálogo é renderizado", async () => {
    await renderHub();
    expect(screen.queryByText("Costela 1kg")).toBeNull();
    expect(screen.queryByText("Coxinha (congelada)")).toBeNull();
    expect(screen.queryByText("Marmita de Frango G")).toBeNull();
  });

  it("congelados aparecem só como ponte factual para o Empório", async () => {
    await renderHub();
    const ponte = screen.getByRole("link", { name: /Empório/i });
    expect(ponte.getAttribute("href")).toBe("/emporio#congelados");
    // e não como uma das portas
    const portas = document.querySelectorAll('[data-umami-event="encomenda_hub_click"]');
    expect([...portas].some((p) => /congelado/i.test(p.textContent ?? ""))).toBe(false);
  });
});

describe("Hub /encomenda — copy honesta de antecedência (P2)", () => {
  it("lead time 0 não promete antecedência nenhuma", async () => {
    settingsRow.orderLeadTimeHours = 0;
    await renderHub();
    expect(screen.queryByText(/antecedência/i)).toBeNull();
  });

  it("lead time positivo mostra o número real", async () => {
    settingsRow.orderLeadTimeHours = 24;
    await renderHub();
    expect(screen.getByText("pelo menos 24 horas")).toBeTruthy();
  });
});

describe("Hub /encomenda — link legado ?ponto= (RC3-A.1 §1)", () => {
  // O destino preserva a INTENÇÃO, não o formato antigo: o modo PONTO só vendia
  // CONGELADOS, e essa família mora no Empório desde o RC2. Mandar para
  // /encomenda/assados seria um pulo a mais até um catálogo vazio.
  it("vai direto para o fluxo do Empório que atende o ponto", async () => {
    await expect(renderHub({ ponto: "lencois" })).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirecionou).toHaveBeenCalledWith("/emporio/encomenda?ponto=lencois");
  });

  it("NUNCA passa por /encomenda/assados", async () => {
    await expect(renderHub({ ponto: "lencois" })).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirecionou.mock.calls.flat().join(" ")).not.toContain("/encomenda/assados");
  });

  it("preserva encoding de valores com caractere especial", async () => {
    await expect(renderHub({ ponto: "ponto com espaço" })).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirecionou).toHaveBeenCalledWith("/emporio/encomenda?ponto=ponto%20com%20espa%C3%A7o");
  });

  it("ponto desconhecido segue o mesmo caminho — quem decide é a página de destino", async () => {
    await expect(renderHub({ ponto: "nao-existe" })).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirecionou).toHaveBeenCalledWith("/emporio/encomenda?ponto=nao-existe");
  });

  it("sem ?ponto= não redireciona (nada de loop)", async () => {
    await renderHub();
    expect(redirecionou).not.toHaveBeenCalled();
  });

  it("o destino não é o próprio Hub — sem loop possível", async () => {
    await expect(renderHub({ ponto: "lencois" })).rejects.toThrow(/NEXT_REDIRECT/);
    const destino = redirecionou.mock.calls[0][0] as string;
    expect(destino.startsWith("/encomenda")).toBe(false);
  });
});

describe("Hub /encomenda — formulário de evento (§10/§12/§29)", () => {
  it("tem os quatro campos rotulados", async () => {
    await renderHub();
    for (const rotulo of [
      /Seu nome/i,
      /Data pretendida/i,
      /Quantas pessoas/i,
      /O que você precisa/i,
    ]) {
      expect(screen.getByLabelText(rotulo)).toBeTruthy();
    }
  });

  it("NÃO pede telefone — sem persistência ele não teria consumidor (RC3-A.1 §11)", async () => {
    await renderHub();
    expect(screen.queryByLabelText(/WhatsApp com DDD/i)).toBeNull();
    const form = document.querySelector("#evento form")!;
    expect(form.querySelectorAll("input, textarea")).toHaveLength(4);
    expect(form.querySelector('[inputmode="tel"], [autocomplete="tel"], [type="tel"]')).toBeNull();
  });

  it("o submit inválido foca o primeiro campo com erro", async () => {
    await renderHub();
    (screen.getByRole("button", { name: /Continuar no WhatsApp/i }) as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.activeElement?.id).toBe("evento-nome");
  });

  it("o botão de WhatsApp mede sem PII", async () => {
    await renderHub();
    const botao = screen.getByRole("button", { name: /Continuar no WhatsApp/i });
    expect(botao.getAttribute("data-umami-event")).toBe("pedido_evento_whatsapp");
    expect(botao.getAttribute("data-umami-event-origem")).toBe("encomenda");
    // nenhum atributo de analytics carrega nome, telefone ou descrição
    const atributos = [...botao.attributes].map((a) => a.name);
    expect(atributos.some((a) => /nome|telefone|descricao|phone/i.test(a))).toBe(false);
  });
});
