import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Motor dos funis guiados (SLICE A do UX-RC1).
 *
 * `useSearchParams` é mockado como o Next 15 se comporta: `history.pushState`
 * nativo atualiza os search params sem recarregar a página. Por isso o teste
 * instrumenta pushState/replaceState pra avisar os assinantes — é o que permite
 * exercitar o VOLTAR DO NAVEGADOR de verdade (popstate).
 */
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
    useRouter: () => ({ push: vi.fn() }),
  };
});

import { useCallback } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useBuilderDraft, useBuilderNav, useGuardaDeEtapa } from "@/components/public/builder/useBuilder";
import { builderStorageKey, type BuilderConfig } from "@/domain/builder-config";

/** Terceira família (Coxa e Sobrecoxa): só uma config — nenhum componente novo. */
const COXA: BuilderConfig = {
  id: "coxa-teste",
  titulo: "Monte seu combo de coxa",
  storageVersion: 1,
  passos: [
    { id: "inicio", kind: "vitrine" },
    { id: "corte", kind: "escolha" },
    { id: "arroz", kind: "escolha" },
    { id: "revisao", kind: "revisao" },
    { id: "data", kind: "agenda" },
  ],
};

type Salvo = { v: 1; atual: { corte: string } | null };
const VAZIO: Salvo = { v: 1, atual: null };

function Funil({ config = COXA }: { config?: BuilderConfig }) {
  const { etapa, editando, ir, alcancada } = useBuilderNav(config);
  const sanitizar = useCallback((s: Salvo) => s, []);
  const { hyd, st, setSt } = useBuilderDraft<Salvo>(config, VAZIO, sanitizar);
  useGuardaDeEtapa(config, etapa, { hyd, temAtual: !!st.atual, temPedido: !!st.atual }, ir);
  if (!hyd) return <div>carregando</div>;
  return (
    <div>
      <p data-testid="etapa">{etapa}</p>
      <p data-testid="alcancada">{alcancada}</p>
      <p data-testid="editando">{editando ? "sim" : "nao"}</p>
      <p data-testid="rascunho">{st.atual?.corte ?? "vazio"}</p>
      <button onClick={() => setSt((p) => ({ ...p, atual: { corte: "6un" } }))}>Escolher corte</button>
      <button onClick={() => ir("corte")}>ir corte</button>
      <button onClick={() => ir("arroz")}>ir arroz</button>
      <button onClick={() => ir("data")}>ir data</button>
      <button onClick={() => ir("revisao", { edit: true })}>editar revisao</button>
    </div>
  );
}

const CHAVE = builderStorageKey(COXA);

beforeEach(() => {
  window.history.replaceState(null, "", "/encomenda/coxa");
  localStorage.clear();
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, "pushState").mockImplementation((...a: Parameters<typeof push>) => {
    push(...a);
    window.dispatchEvent(new Event("__navsync"));
  });
  vi.spyOn(window.history, "replaceState").mockImplementation((...a: Parameters<typeof replace>) => {
    replace(...a);
    window.dispatchEvent(new Event("__navsync"));
  });
});
afterEach(() => vi.restoreAllMocks());

describe("motor dos funis — navegação por ?etapa=", () => {
  it("começa no primeiro passo e a URL fica limpa", async () => {
    render(<Funil />);
    expect((await screen.findByTestId("etapa")).textContent).toBe("inicio");
    expect(window.location.search).toBe("");
  });

  it("avançar escreve ?etapa= na URL (link/refresh caem na mesma tela)", async () => {
    render(<Funil />);
    await screen.findByTestId("etapa");
    fireEvent.click(screen.getByText("Escolher corte"));
    fireEvent.click(screen.getByText("ir corte"));
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("corte"));
    expect(window.location.search).toBe("?etapa=corte");
  });

  it("o VOLTAR DO NAVEGADOR desfaz uma etapa (não sai do funil)", async () => {
    render(<Funil />);
    await screen.findByTestId("etapa");
    fireEvent.click(screen.getByText("Escolher corte"));
    fireEvent.click(screen.getByText("ir corte"));
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("corte"));
    fireEvent.click(screen.getByText("ir arroz"));
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("arroz"));

    window.history.back();
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("corte"));
    window.history.back();
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("inicio"));
  });

  it("modo edição (?edit=1) volta pra revisão depois de alterar", async () => {
    render(<Funil />);
    await screen.findByTestId("etapa");
    fireEvent.click(screen.getByText("Escolher corte"));
    fireEvent.click(screen.getByText("editar revisao"));
    await waitFor(() => expect(screen.getByTestId("editando").textContent).toBe("sim"));
    expect(window.location.search).toContain("edit=1");
  });

  it("'alcançado' acompanha o passo (o resumo parcial não inventa item)", async () => {
    render(<Funil />);
    await screen.findByTestId("etapa");
    fireEvent.click(screen.getByText("Escolher corte"));
    expect(screen.getByTestId("alcancada").textContent).toBe("0");
    fireEvent.click(screen.getByText("ir arroz"));
    await waitFor(() => expect(screen.getByTestId("alcancada").textContent).toBe("2"));
  });
});

describe("motor dos funis — guardas e rascunho", () => {
  it("URL de etapa avançada sem rascunho cai no começo (não quebra a tela)", async () => {
    window.history.replaceState(null, "", "/encomenda/coxa?etapa=data");
    render(<Funil />);
    await waitFor(() => expect(screen.getByTestId("etapa").textContent).toBe("inicio"));
  });

  it("rascunho é salvo na chave do funil e volta na próxima visita", async () => {
    const { unmount } = render(<Funil />);
    await screen.findByTestId("etapa");
    fireEvent.click(screen.getByText("Escolher corte"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(CHAVE)!).atual.corte).toBe("6un"));
    unmount();

    render(<Funil />);
    await waitFor(() => expect(screen.getByTestId("rascunho").textContent).toBe("6un"));
  });

  it("rascunho de versão antiga é descartado (formato mudou)", async () => {
    localStorage.setItem(CHAVE, JSON.stringify({ v: 0, atual: { corte: "formato-velho" } }));
    render(<Funil />);
    await waitFor(() => expect(screen.getByTestId("rascunho").textContent).toBe("vazio"));
  });

  it("um funil não lê o rascunho do outro", async () => {
    localStorage.setItem("casaroxa_monte_combo_v2", JSON.stringify({ v: 1, atual: { corte: "do-combo" } }));
    render(<Funil />);
    await waitFor(() => expect(screen.getByTestId("rascunho").textContent).toBe("vazio"));
  });

  it("localStorage indisponível (aba anônima) não derruba o funil", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    render(<Funil />);
    expect((await screen.findByTestId("etapa")).textContent).toBe("inicio");
    getItem.mockRestore();
  });
});
