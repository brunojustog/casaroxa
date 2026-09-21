import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReceitaDaCozinhaForm } from "@/components/cozinha/ReceitaDaCozinhaForm";

/**
 * A tela da cozinha e o erro de ordem de grandeza.
 *
 * Os ingredientes estão em unidades misturadas. O erro caro é digitar `500` num
 * ingrediente medido em QUILOS pensando em gramas: o custo sai 1000× errado e a cascata
 * leva isso pro CMV em silêncio. Estes testes provam as duas defesas:
 *   1. a quantidade só abre depois do ingrediente, e o campo diz a unidade;
 *   2. valor fora de escala PERGUNTA antes de gravar — e não grava enquanto ela não confirma.
 */

const salvar = vi.hoisted(() => vi.fn());

vi.mock("@/server/actions/cozinha", () => ({
  salvarReceitaDaCozinhaAction: salvar,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const INGREDIENTES = [
  { id: "ing-farinha", nome: "Farinha de trigo", unidade: "KG" },
  { id: "ing-creme", nome: "Creme de leite", unidade: "G" },
  { id: "ing-ovos", nome: "Ovos", unidade: "UNIDADE" },
];

const PRODUTO = {
  id: "prod-1",
  name: "Enroladinho de Salsicha — Frito (congelado)",
  imageUrl: null,
  itens: [],
};

function montar() {
  return render(
    <ReceitaDaCozinhaForm
      produto={PRODUTO as never}
      ingredientes={INGREDIENTES as never}
    />,
  );
}

beforeEach(() => {
  salvar.mockReset();
  salvar.mockResolvedValue({ ok: true });
});

describe("a quantidade só faz sentido depois da unidade", () => {
  it("nasce fechada, dizendo o que falta — sem ingrediente, número nenhum quer dizer nada", () => {
    montar();
    const campo = screen.getByPlaceholderText("Escolha o ingrediente primeiro");
    expect((campo as HTMLInputElement).disabled).toBe(true);
  });

  it("escolhido o ingrediente, o campo abre JÁ dizendo a unidade", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");

    const campo = await screen.findByPlaceholderText("Quanto vai, em quilos?");
    expect((campo as HTMLInputElement).disabled).toBe(false);
  });

  it("a unidade é a do ingrediente, não um padrão fixo em gramas", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Ovos");

    const campo = await screen.findByPlaceholderText("Quanto vai, em unidades?");
    expect((campo as HTMLInputElement).disabled).toBe(false);
  });
});

describe("a trava de ordem de grandeza", () => {
  it("500 num ingrediente em quilos: PERGUNTA e não grava", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em quilos?"), "500");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));

    expect(await screen.findByText("Confere esta quantidade?")).toBeTruthy();
    expect(salvar).not.toHaveBeenCalled();
  });

  it("o aviso sugere a conversão que ela provavelmente quis (0,5)", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em quilos?"), "500");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));

    const aviso = await screen.findByRole("alert");
    expect(aviso.textContent).toContain("Farinha de trigo");
    expect(aviso.textContent).toContain("0,5");
  });

  it("'Vou corrigir' fecha o aviso e continua sem gravar", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em quilos?"), "500");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));
    await user.click(await screen.findByRole("button", { name: "Vou corrigir" }));

    await waitFor(() =>
      expect(screen.queryByText("Confere esta quantidade?")).toBeNull(),
    );
    expect(salvar).not.toHaveBeenCalled();
  });

  it("ela é quem manda: confirmando, grava o valor que ela digitou", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em quilos?"), "500");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));
    await user.click(await screen.findByRole("button", { name: "Está certo, pode salvar" }));

    await waitFor(() => expect(salvar).toHaveBeenCalledTimes(1));
    expect(salvar.mock.calls[0][0].items[0]).toMatchObject({
      ingredientId: "ing-farinha",
      quantity: "500",
    });
  });

  it("quantidade normal não é interrompida — 0,5 quilo salva direto", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Farinha de trigo");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em quilos?"), "0,5");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));

    await waitFor(() => expect(salvar).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Confere esta quantidade?")).toBeNull();
  });

  it("600 gramas de creme de leite passa direto — é quantidade real de receita daqui", async () => {
    const user = userEvent.setup();
    montar();
    await user.type(screen.getByPlaceholderText("Digite o ingrediente"), "Creme de leite");
    await user.type(await screen.findByPlaceholderText("Quanto vai, em gramas?"), "600");
    await user.click(screen.getByRole("button", { name: "Salvar receita" }));

    await waitFor(() => expect(salvar).toHaveBeenCalledTimes(1));
  });
});
