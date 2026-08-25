import { describe, it, expect, vi } from "vitest";

// Evita inicialização pesada/ESM no grafo de imports das tools.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn() }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s,
  isAsaasConfigured: () => false,
}));
vi.mock("@/server/services/raffle.service", () => ({
  confirmRaffleEntriesFromPayment: vi.fn(),
  releasePendingRaffleEntries: vi.fn(),
}));

import { TOOLS_BY_NAME } from "@/server/ai/tools";

/**
 * AI-01 — Tools destrutivas do chat sem gate de ADMIN.
 *
 * O gate real (chat.service.ts:212) é:
 *   if (tool.requiresRole === "ADMIN" && ctx.userRole !== "ADMIN") → nega
 * Logo, uma tool destrutiva SEM `requiresRole:"ADMIN"` roda para OPERADOR.
 * `cancel_sale` e `register_stock_movement` são destructive:true mas não
 * declaram requiresRole → OPERADOR consegue cancelar venda e mexer no estoque.
 *
 * Este teste replica o predicado do gate e DEVE FALHAR hoje (não bloqueadas).
 */
function blockedForOperador(tool: any): boolean {
  // espelha chat.service.ts:212
  return tool?.requiresRole === "ADMIN";
}

describe("AI-01 · tools destrutivas exigem ADMIN?", () => {
  it("cancel_sale e register_stock_movement devem bloquear OPERADOR", () => {
    for (const name of ["cancel_sale", "register_stock_movement"]) {
      const tool = TOOLS_BY_NAME.get(name);
      expect(tool, `tool ${name} deveria existir`).toBeTruthy();
      expect(tool!.destructive).toBe(true);
      // DESEJADO: destrutiva ⇒ bloqueada p/ OPERADOR. HOJE = false (bug AI-01).
      expect(blockedForOperador(tool)).toBe(true);
    }
  });

  it("consistência: TODA tool destrutiva deveria exigir ADMIN", () => {
    const semGate = [...TOOLS_BY_NAME.values()]
      .filter((t: any) => t.destructive && t.requiresRole !== "ADMIN")
      .map((t: any) => t.name);
    // Esperado (pós-fix): lista vazia. Hoje contém cancel_sale + register_stock_movement.
    expect(semGate).toEqual([]);
  });
});
