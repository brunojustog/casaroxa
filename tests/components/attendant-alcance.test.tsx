import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/server/actions/attendant", () => ({
  setAttendantTestPhonesAction: vi.fn(),
  setConversationHandoffAction: vi.fn(),
  toggleAttendantAction: vi.fn(),
}));

import { render, screen } from "@testing-library/react";
import { AttendantClient } from "@/components/attendant/AttendantClient";

/**
 * G0.6 — o painel do atendente tem de dizer a VERDADE sobre quem está sendo atendido.
 *
 * Até esta fase ele derivava o estado de "tem texto no campo", e por isso afirmava
 * "Respondendo a todos os clientes no WhatsApp da loja" exatamente no caso em que a lista
 * estava vazia — que era, de fato, quando a IA respondia a todos (AI-SAFE-001).
 *
 * Fechada a falha, a mesma tela passaria a mentir do outro lado: diria "respondendo a
 * todos" enquanto ninguém era respondido. Um atendente mudo sem aviso é tão ruim quanto um
 * atendente solto sem aviso — em ambos os casos o Bruno só descobre pelo cliente.
 *
 * Por isso o painel agora deriva do MESMO parser que decide de verdade, e estes testes
 * fixam as três leituras possíveis.
 */

const base = {
  enabled: true,
  webhookConfigured: true,
  usageCount30d: 0,
  usageCostUsd30d: 0,
  originSummary: { total: 0, ads: 0, organic: 0, topAds: [] },
  conversations: [],
};

function montar(testPhones: string, enabled = true) {
  return render(<AttendantClient {...base} enabled={enabled} testPhones={testPhones} />);
}

describe("painel do atendente — alcance real", () => {
  it("lista válida: diz quantos telefones, e mostra quais", () => {
    montar("5514996632710");
    expect(screen.getByText(/Respondendo SÓ aos 1 telefone/i)).toBeTruthy();
    expect(screen.getByText(/MODO TESTE/)).toBeTruthy();
    // Forma CANONICA (sem DDI) — e exatamente a que o comparador usa. Mostrar o cru
    // esconderia do Bruno o que o sistema entendeu do que ele digitou.
    expect(screen.getByText(/14996632710/)).toBeTruthy();
  });

  it("dois telefones válidos: conta os dois", () => {
    montar("5514996632710, 5514991234567");
    expect(screen.getByText(/Respondendo SÓ aos 2 telefone/i)).toBeTruthy();
  });

  it("lista vazia: diz que NINGUÉM recebe — e não diz 'todos'", () => {
    const { container } = montar("");
    expect(screen.getByText(/Ninguém recebe resposta: a lista de telefones está vazia/i)).toBeTruthy();
    expect(screen.getByText(/SEM DESTINATÁRIOS/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/Respondendo a todos/i);
  });

  it("campo preenchido que não vira telefone: avisa em vez de deixar descobrir pelo silêncio", () => {
    montar("(14) 99663-2710");
    expect(screen.getByText(/não é um telefone válido/i)).toBeTruthy();
    expect(screen.getByText(/provavelmente há espaço dentro do número/i)).toBeTruthy();
    expect(screen.getByText(/ninguém recebe resposta da IA/i)).toBeTruthy();
  });

  it("desligado continua desligado, sem alarme de destinatário", () => {
    const { container } = montar("5514996632710", false);
    expect(screen.getByText(/ninguém recebe resposta automática/i)).toBeTruthy();
    expect(container.textContent).not.toMatch(/SEM DESTINATÁRIOS/);
  });

  it("a instrução antiga 'deixe vazio pra responder a todos' não existe mais", () => {
    const { container } = montar("5514996632710");
    expect(container.textContent).not.toMatch(/vazio pra responder a todos/i);
    expect(container.textContent).toMatch(/Lista vazia/i);
  });
});
