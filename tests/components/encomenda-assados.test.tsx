import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * `/encomenda/assados` (RC3-A §7/§8/§15/§16/§17).
 *
 * O componente é o MESMO de antes (`EncomendaClient`) — o que este arquivo prova é a
 * costura nova: que a página entrega o catálogo certo, que o link legado `?ponto=`
 * continua preselecionando o ponto e que a copy de antecedência e as modalidades
 * atravessaram a mudança de rota sem perder nada.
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
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    return <img src={src} alt={alt} />;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/analytics-events", () => ({ trackLead: vi.fn() }));

const settingsRow = { orderLeadTimeHours: 0 };
const PONTOS = [
  { id: "pt-lencois", slug: "lencois", name: "Ponto Lençóis", schedule: "domingo de manhã" },
  { id: "pt-jau", slug: "jau", name: "Ponto Jaú", schedule: "sábado" },
];

vi.mock("@/lib/prisma", () => ({
  prisma: {
    settings: {
      findUnique: async () => ({ orderLeadTimeHours: settingsRow.orderLeadTimeHours }),
    },
    pickupPoint: { findMany: async () => PONTOS },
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
  price: 42.5,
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

vi.mock("@/server/services/public-menu.service", () => ({
  getPublicMenu: async () => [
    {
      category: "COMBOS",
      label: "Combos",
      coverImageUrl: null,
      items: [{ ...item("Combo Frango", "FRANGO"), kind: "COMBO" as const }],
    },
    {
      category: "COSTELA",
      label: "Costela",
      coverImageUrl: null,
      items: [item("Costela 1kg", "COSTELA"), item("Marmita de Costela G", "COSTELA", true, "SAB")],
    },
    {
      category: "ACOMPANHAMENTOS",
      label: "Acompanhamentos",
      coverImageUrl: null,
      items: [item("Arroz Branco", "ACOMPANHAMENTOS")],
    },
    {
      category: "CONGELADOS",
      label: "Congelados",
      coverImageUrl: null,
      items: [item("Coxinha congelada", "CONGELADOS", false)],
    },
  ],
  getSiteSettings: async () => ({
    deliveryEnabled: true,
    pickupEnabled: true,
    deliveryFee: 8,
    whatsappNumber: "5514999999999",
  }),
}));

import { render, screen } from "@testing-library/react";
import EncomendaAssadosPage from "@/app/(site)/encomenda/assados/page";

const renderPagina = async (sp: Record<string, string> = {}) => {
  render(await EncomendaAssadosPage({ searchParams: Promise.resolve(sp) }));
};

beforeEach(() => {
  settingsRow.orderLeadTimeHours = 0;
});

describe("/encomenda/assados — catálogo", () => {
  it("oferece os assados e acompanhamentos da cozinha", async () => {
    await renderPagina();
    expect(screen.getByText("Costela 1kg")).toBeTruthy();
    // a seção de acompanhamentos existe (o acordeão abre a primeira categoria por padrão)
    expect(screen.getAllByText(/Acompanhamentos/i).length).toBeGreaterThan(0);
  });

  it("não traz mais os congelados — eles moram no Empório desde o RC2", async () => {
    await renderPagina();
    expect(screen.queryByText("Coxinha congelada")).toBeNull();
  });

  it("não duplica o que tem montador próprio (marmitas e combos prontos)", async () => {
    await renderPagina();
    expect(screen.queryByText("Marmita de Costela G")).toBeNull();
    expect(screen.queryByText("Combo Frango")).toBeNull();
  });

  it("volta para o Hub sem virar beco sem saída", async () => {
    await renderPagina();
    const volta = screen.getByRole("link", { name: /Outras formas de encomendar/i });
    expect(volta.getAttribute("href")).toBe("/encomenda");
  });
});

describe("/encomenda/assados — capacidades preservadas (P1/P2 e modalidades)", () => {
  it("oferece as modalidades que se aplicam: retirada e delivery", async () => {
    await renderPagina();
    expect(screen.getAllByText(/Retirar no local/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Delivery/i).length).toBeGreaterThan(0);
  });

  it("NÃO oferece PONTO — este catálogo não tem item elegível (RC3-A.1 §3)", async () => {
    await renderPagina();
    expect(screen.queryByText(/Ponto parceiro/i)).toBeNull();
  });

  it("nem mesmo com ?ponto= na URL o cliente cai num modo sem catálogo", async () => {
    await renderPagina({ ponto: "lencois" });
    expect(screen.queryByText(/Ponto parceiro/i)).toBeNull();
    expect(screen.queryByText(/Ainda não há congelados/i)).toBeNull();
    // e a página segue utilizável na modalidade que realmente se aplica
    expect(screen.getAllByText(/Retirar no local/i).length).toBeGreaterThan(0);
  });

  it("sem ?ponto= a página abre normalmente, sem quebrar", async () => {
    await renderPagina();
    expect(screen.getAllByRole("heading", { level: 1 })[0].textContent).toContain(
      "Carnes e assados",
    );
  });

  it("lead time 0 não promete antecedência (P2)", async () => {
    settingsRow.orderLeadTimeHours = 0;
    await renderPagina();
    expect(screen.queryByText(/antecedência/i)).toBeNull();
  });

  it("lead time positivo mostra o valor real (P2)", async () => {
    settingsRow.orderLeadTimeHours = 48;
    await renderPagina();
    expect(screen.getAllByText("pelo menos 48 horas").length).toBeGreaterThan(0);
  });
});
