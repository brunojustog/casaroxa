import { describe, it, expect, vi } from "vitest";

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt } = props as { src: string; alt: string };
    return <img src={src} alt={alt} />;
  },
}));
vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode } & Record<string, unknown>) => {
    const { href, children, ...rest } = props;
    return <a href={href} {...(rest as Record<string, string>)}>{children}</a>;
  },
}));

import { render, screen } from "@testing-library/react";
import { CommerceEntryCard } from "@/components/public/CommerceEntryCard";

const base = {
  href: "/encomenda/combos?combo=costela",
  titulo: "Combo Costela",
  descricao: "Costela assada + acompanhamentos",
  preco: "A partir de R$ 84,90",
  imagem: "/fotos/costela.webp",
  familia: "costela",
} as const;

describe("CommerceEntryCard (entrada comercial reutilizável)", () => {
  it("leva para o destino com a família no deep link", () => {
    render(<CommerceEntryCard {...base} origem="home" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/encomenda/combos?combo=costela");
  });

  it("emite UM evento de montador, distinguindo família e origem", () => {
    const { container } = render(<CommerceEntryCard {...base} origem="home" />);
    const eventos = container.querySelectorAll('[data-umami-event="montador_click"]');
    expect(eventos).toHaveLength(1); // nada de disparo duplicado
    expect(eventos[0].getAttribute("data-umami-event-familia")).toBe("costela");
    expect(eventos[0].getAttribute("data-umami-event-origem")).toBe("home");
  });

  it("o mesmo card no cardápio muda só a origem (um componente, não dois)", () => {
    const { container } = render(<CommerceEntryCard {...base} origem="cardapio" />);
    expect(container.querySelector('[data-umami-event="montador_click"]')?.getAttribute("data-umami-event-origem")).toBe("cardapio");
  });

  it("não inventa selo comercial (promoção, mais vendido, favorito)", () => {
    render(<CommerceEntryCard {...base} origem="home" />);
    expect(screen.queryByText(/promoç/i)).toBeNull();
    expect(screen.queryByText(/mais vendido|mais pedido|favorito|imperdível/i)).toBeNull();
  });

  it("mostra preço e descrição factuais", () => {
    render(<CommerceEntryCard {...base} origem="home" />);
    expect(screen.getByText("A partir de R$ 84,90")).toBeTruthy();
    expect(screen.getByText("Costela assada + acompanhamentos")).toBeTruthy();
  });

  it("sem preço não renderiza espaço de preço vazio", () => {
    render(<CommerceEntryCard {...base} preco={null} origem="cardapio" />);
    expect(screen.queryByText(/R\$/)).toBeNull();
  });

  it("aviso de disponibilidade aparece quando informado", () => {
    render(<CommerceEntryCard {...base} origem="cardapio" aviso="Sai sábado" />);
    expect(screen.getByText("Sai sábado")).toBeTruthy();
  });

  it("imagem tem alt com o nome do produto; sem imagem cai no ícone", () => {
    const { unmount } = render(<CommerceEntryCard {...base} origem="home" />);
    expect(screen.getByAltText("Combo Costela")).toBeTruthy();
    unmount();
    render(<CommerceEntryCard {...base} imagem={null} origem="home" />);
    expect(screen.queryByAltText("Combo Costela")).toBeNull();
  });

  it("título é heading (semântica real, não só tamanho de fonte)", () => {
    render(<CommerceEntryCard {...base} origem="home" destaque />);
    expect(screen.getByRole("heading", { name: "Combo Costela" })).toBeTruthy();
  });
});
