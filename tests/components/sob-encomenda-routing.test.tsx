import { describe, it, expect, vi } from "vitest";

/**
 * RC3-A.1 §5/§6/§8/§9 — para onde o botão "Encomendar" manda o cliente.
 *
 * O cenário que importa é o do Google: os 28 itens de Minas `SOB_ENCOMENDA` estão
 * fora da vitrine desde o RC2, mas **as URLs continuam vivas e no sitemap**. Alguém
 * cai direto na página de detalhe. Sem viagem de compra aberta, essa página não pode
 * oferecer um CTA que não leva a lugar nenhum — nem, muito menos, mandar um queijo de
 * Minas para o fluxo de assados.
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
vi.mock("@/lib/analytics-events", () => ({
  trackLead: vi.fn(),
  trackViewContent: vi.fn(),
  trackAddToCart: vi.fn(),
  trackInitiateCheckout: vi.fn(),
  trackPurchase: vi.fn(),
  trackSearch: vi.fn(),
}));
// O carrinho tem provider próprio; aqui só interessa o CTA de encomenda.
vi.mock("@/components/public/cart/MenuItemActions", () => ({
  MenuItemActions: () => <button type="button">Adicionar ao carrinho</button>,
}));

import { render, screen } from "@testing-library/react";
import { MenuItemCard } from "@/components/public/MenuItemCard";
import { MenuItemDetail } from "@/components/public/MenuItemDetail";
import type { PublicMenuItem } from "@/server/services/public-menu.service";

const item = (over: Partial<PublicMenuItem> & { name: string }): PublicMenuItem =>
  ({
    id: `id-${over.name}`,
    slug: over.name.toLowerCase().replace(/\s+/g, "-"),
    kind: "PRODUTO",
    description: null,
    price: 47,
    imageUrl: null,
    portionLabel: null,
    category: "EMPORIO",
    subcategory: null,
    ingredientsPublic: null,
    gallery: [],
    youtubeUrl: null,
    savings: null,
    topPick: false,
    sobEncomenda: true,
    requiresKitchen: false,
    availableDays: null,
    ...over,
  }) as PublicMenuItem;

const hrefs = () =>
  [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");

const MINAS = item({ name: "Queijo Parmesao Defumado", category: "EMPORIO" as never });

describe("Minas SOB_ENCOMENDA aberto direto, SEM viagem (§8)", () => {
  it("o card não oferece CTA morto — mostra o fato", () => {
    render(<MenuItemCard item={MINAS} viagemAberta={false} />);
    expect(hrefs()).not.toContain("/encomenda/assados");
    expect(hrefs()).not.toContain("/emporio/encomenda");
    expect(screen.getByText(/próxima viagem para Minas for marcada/i)).toBeTruthy();
  });

  it("a página de detalhe também não oferece CTA morto", () => {
    render(<MenuItemDetail item={MINAS} viagemAberta={false} />);
    expect(hrefs()).not.toContain("/encomenda/assados");
    expect(hrefs()).not.toContain("/emporio/encomenda");
    expect(screen.getByText(/próxima viagem para Minas for marcada/i)).toBeTruthy();
  });

  it("o padrão (sem contexto) é o conservador", () => {
    render(<MenuItemDetail item={MINAS} />);
    expect(hrefs()).not.toContain("/encomenda/assados");
  });

  it("não instrui a fazer um pedido que hoje não tem como ser feito", () => {
    render(<MenuItemDetail item={MINAS} viagemAberta={false} />);
    expect(screen.queryByText(/Faça seu pedido com/i)).toBeNull();
  });
});

describe("Minas SOB_ENCOMENDA COM viagem aberta (§9)", () => {
  it("o card leva ao fluxo de encomenda do Empório, nunca aos assados", () => {
    render(<MenuItemCard item={MINAS} viagemAberta={true} />);
    expect(hrefs()).toContain("/emporio/encomenda");
    expect(hrefs()).not.toContain("/encomenda/assados");
    expect(screen.getByText(/Encomendar na próxima viagem/i)).toBeTruthy();
  });

  it("a página de detalhe idem", () => {
    render(<MenuItemDetail item={MINAS} viagemAberta={true} />);
    expect(hrefs()).toContain("/emporio/encomenda");
    expect(hrefs()).not.toContain("/encomenda/assados");
  });

  it("com viagem aberta, a explicação de sob encomenda volta a fazer sentido", () => {
    render(<MenuItemDetail item={MINAS} viagemAberta={true} />);
    expect(screen.getByText(/Faça seu pedido com/i)).toBeTruthy();
  });
});

describe("as outras famílias de prateleira (§6)", () => {
  it("congelado sob encomenda vai para a âncora do Empório", () => {
    render(
      <MenuItemCard
        item={item({ name: "Coxinha congelada", category: "CONGELADOS" as never })}
        viagemAberta={false}
      />,
    );
    expect(hrefs()).toContain("/emporio#congelados");
    expect(hrefs()).not.toContain("/encomenda/assados");
  });

  it("Casa & Churrasco sob encomenda também", () => {
    render(
      <MenuItemCard
        item={item({ name: "Panela de ferro", category: "CASA_CHURRASCO" as never })}
        viagemAberta={false}
      />,
    );
    expect(hrefs()).toContain("/emporio#casa-churrasco");
    expect(hrefs()).not.toContain("/encomenda/assados");
  });
});

describe("pronta entrega do Empório nunca fica indisponível (§14/§16)", () => {
  const PRONTA = item({
    name: "Doce de Leite Pastoso",
    category: "EMPORIO" as never,
    sobEncomenda: false,
    requiresKitchen: false,
  });

  it("queijo/doce ATIVO de prateleira mantém a compra normal, sem viagem aberta", () => {
    render(<MenuItemCard item={PRONTA} viagemAberta={false} />);
    expect(screen.getByRole("button", { name: /Adicionar ao carrinho/i })).toBeTruthy();
    expect(screen.queryByText(/próxima viagem/i)).toBeNull();
    expect(hrefs()).not.toContain("/emporio/encomenda");
  });

  it("e na página de detalhe também", () => {
    render(<MenuItemDetail item={PRONTA} viagemAberta={false} />);
    expect(screen.queryByText(/próxima viagem/i)).toBeNull();
    expect(screen.queryByText(/Faça seu pedido com/i)).toBeNull();
  });
});

describe("produto resolvido por montador (RC3-B §13)", () => {
  const COXA4 = item({
    name: "Coxa e Sobrecoxa — 4 un.",
    category: "FRANGO" as never,
    sobEncomenda: false,
    requiresKitchen: true,
  });

  it("a URL direta leva ao montador, não ao carrinho", () => {
    render(<MenuItemDetail item={COXA4} />);
    expect(hrefs()).toContain("/encomenda/combos?combo=coxa");
    expect(screen.getByText(/Montar combo/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Adicionar ao carrinho/i })).toBeNull();
  });

  it("NÃO diz 'preparado sob encomenda' — o item não é sob encomenda", () => {
    render(<MenuItemDetail item={COXA4} />);
    expect(screen.queryByText(/preparado sob encomenda/i)).toBeNull();
    expect(screen.queryByText(/Faça seu pedido com/i)).toBeNull();
  });

  it("o SKU de 2 un mantém a compra normal", () => {
    const COXA2 = item({
      name: "Coxa e Sobrecoxa — 2 un.",
      category: "FRANGO" as never,
      sobEncomenda: false,
      requiresKitchen: true,
    });
    render(<MenuItemCard item={COXA2} />);
    expect(hrefs()).not.toContain("/encomenda/combos?combo=coxa");
    expect(screen.getByRole("button", { name: /Adicionar ao carrinho/i })).toBeTruthy();
  });
});

describe("a cozinha continua indo para os assados", () => {
  it("suíno sob encomenda (existem 9 no catálogo, fora da vitrine)", () => {
    render(
      <MenuItemCard
        item={item({ name: "Panceta", category: "SUINOS" as never, requiresKitchen: true })}
        viagemAberta={false}
      />,
    );
    expect(hrefs()).toContain("/encomenda/assados");
  });

  it("e o item que NÃO é sob encomenda segue com o carrinho, sem CTA de encomenda", () => {
    render(
      <MenuItemCard
        item={item({
          name: "Costela 1kg",
          category: "COSTELA" as never,
          requiresKitchen: true,
          sobEncomenda: false,
        })}
      />,
    );
    expect(hrefs()).not.toContain("/encomenda/assados");
    expect(hrefs()).not.toContain("/emporio/encomenda");
    expect(screen.getByRole("button", { name: /Adicionar ao carrinho/i })).toBeTruthy();
  });
});
