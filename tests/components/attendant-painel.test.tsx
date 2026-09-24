import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/server/actions/attendant", () => ({
  setConversationHandoffAction: vi.fn(),
}));

import { render } from "@testing-library/react";
import { AttendantClient } from "@/components/attendant/AttendantClient";

/**
 * Painel `/atendente` depois da aposentadoria do atendente automatico (G0.8).
 *
 * Este arquivo substitui `attendant-alcance.test.tsx`, que media quais telefones seriam
 * atendidos. Essa pergunta nao existe mais: ninguem e atendido automaticamente.
 *
 * O que ele garante agora e o mesmo principio de antes, aplicado ao estado novo — o painel
 * nao pode oferecer um controle que nao controla nada. Era exatamente por isso que a
 * versao anterior existia: ela nasceu quando a tela dizia "respondendo a todos" no caso em
 * que ninguem era respondido.
 */

const base = {
  originSummary: { total: 3, ads: 1, organic: 2, topAds: [] },
  conversations: [],
};

describe("painel do atendente — estado aposentado", () => {
  it("diz que a resposta automatica esta DESATIVADA", () => {
    const { container } = render(<AttendantClient {...base} />);
    // O rotulo e o estado ficam em elementos separados; ler o texto do container inteiro
    // evita afirmar sobre a arvore de DOM em vez de sobre o que a pessoa le.
    expect(container.textContent).toMatch(/Resposta automatica/i);
    expect(container.textContent).toMatch(/DESATIVADA/);
  });

  it("explica o motivo, sem deixar o operador adivinhar", () => {
    const { container } = render(<AttendantClient {...base} />);
    expect(container.textContent).toMatch(/rodava na Anthropic e foi desligado/i);
    expect(container.textContent).toMatch(/Nenhum cliente recebe resposta automatica/i);
  });

  it("garante que o registro das conversas continua", () => {
    const { container } = render(<AttendantClient {...base} />);
    expect(container.textContent).toMatch(/continuam sendo registradas/i);
  });

  it("NAO oferece mais chave geral nem lista de telefones de teste", () => {
    const { container } = render(<AttendantClient {...base} />);
    expect(container.textContent).not.toMatch(/MODO TESTE/);
    expect(container.textContent).not.toMatch(/Respondendo SO aos/i);
    expect(container.textContent).not.toMatch(/Salvar/);
    // Um botao de ligar/desligar aqui seria um controle sem efeito.
    expect(container.querySelector('input[type="text"]')).toBeNull();
  });

  it("mantem o resumo de origem, que continua valendo", () => {
    const { container } = render(<AttendantClient {...base} />);
    expect(container.textContent).toMatch(/anúncio|anuncio|Origem/i);
  });
});
