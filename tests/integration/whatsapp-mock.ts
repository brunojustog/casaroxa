import { vi } from "vitest";

// OPS/TEST-01 — mock ÚNICO e compartilhado de `whatsapp.service` para os testes de
// outbox/worker (data-019 + opsext-02).
//
// Por que um helper único: os dois arquivos fazem `vi.mock` do MESMO serviço. Quando
// o vitest os roda no mesmo processo (`--isolate=false`, ou `fileParallelism:false`
// sob isolamento imperfeito), o registro do mock é compartilhado e o SUT
// (`outbound-notification.service`) resolve `sendText` para a função da factory que
// venceu o registro. Se cada arquivo criasse o seu próprio `vi.fn()`, o SUT usaria só
// o do "vencedor" e o beforeEach do outro arquivo configuraria uma referência que o
// SUT não vê → vazamento (`p1` × `prov-123`, mode ignorado, contador zerado).
//
// Solução: um único módulo (singleton no registry) exporta UMA função `sendTextMock` e
// UM `waState`. Ambos os arquivos apontam a factory do `vi.mock` para esta MESMA função
// (via import). Não importa qual factory vence — SUT e testes referenciam a mesma
// função e o mesmo estado. Cada arquivo só CONFIGURA o comportamento no seu beforeEach.

export type WaMode = "sent" | "definitive" | "ambiguous" | "skipped";

export const waState: { sends: number; mode: WaMode; externalId: string } = {
  sends: 0,
  mode: "sent",
  externalId: "prov-123",
};

export const sendTextMock = vi.fn(async (_input: any) => {
  waState.sends++;
  if (waState.mode === "sent") return { ok: true, status: "SENT", logId: "x", externalId: waState.externalId };
  if (waState.mode === "skipped") return { ok: true, status: "SKIPPED", logId: "x", reason: "toggle off" };
  if (waState.mode === "definitive") return { ok: false, status: "FAILED", logId: "x", error: "HTTP 400", failureKind: "definitive" };
  return { ok: false, status: "FAILED", logId: "x", error: "timeout", failureKind: "ambiguous" };
});

/** Factory do `vi.mock("@/server/services/whatsapp.service", ...)` — troca só `sendText`. */
export async function whatsappMockFactory(orig: () => Promise<any>) {
  const actual = await orig();
  return { ...actual, sendText: sendTextMock };
}

/** Reseta o estado do mock (chamar no beforeEach de cada arquivo). Não remove a
 *  implementação — só zera contador/modo/externalId e o histórico de chamadas. */
export function resetWaMock(opts: { mode?: WaMode; externalId?: string } = {}): void {
  waState.sends = 0;
  waState.mode = opts.mode ?? "sent";
  waState.externalId = opts.externalId ?? "prov-123";
  sendTextMock.mockClear();
}
