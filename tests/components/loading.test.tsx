import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingButton } from "@/components/ui/loading-button";

describe("Loading primitives", () => {
  it("Spinner: role=status com rótulo acessível", () => {
    render(<Spinner label="Carregando dados" />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Carregando dados");
  });

  it("Skeleton: aria-hidden (não anunciado por leitor de tela)", () => {
    const { container } = render(<Skeleton className="h-4 w-10" />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("LoadingButton: loading → disabled + aria-busy (bloqueia double action)", () => {
    const onClick = vi.fn();
    render(<LoadingButton loading onClick={onClick}>Salvar</LoadingButton>);
    const btn = screen.getByRole("button");
    expect(btn.hasAttribute("disabled")).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
  });

  it("LoadingButton: sem loading → clique dispara uma vez", async () => {
    const onClick = vi.fn();
    render(<LoadingButton onClick={onClick}>Salvar</LoadingButton>);
    await userEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
