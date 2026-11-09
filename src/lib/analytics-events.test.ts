import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * O QUE ESTE ARQUIVO IMPEDE (pego em 09/11/2026, clicando — não lendo código).
 *
 * `trackLead` serve a conversões diferentes: encomenda enviada e entrada no grupo de
 * WhatsApp. Para o Meta as duas são "Lead", porque é o evento que ele otimiza. Mas o Umami
 * é o painel que o Bruno lê para saber quanto vendeu, e lá elas NÃO podem virar a mesma
 * linha: ao reusar `trackLead` para o grupo, cada entrada passou a contar como
 * "encomenda-enviada" e inflava silenciosamente o número de encomendas.
 *
 * O erro não aparecia em tipo nem em teste de unidade — só vendo o que sai no clique.
 */

type Chamada = [string, ...unknown[]];

async function carregarComEspioes() {
  const fbq = vi.fn();
  const umamiTrack = vi.fn();
  const dataLayer: unknown[] = [];
  vi.stubGlobal("window", {
    fbq,
    umami: { track: umamiTrack },
    dataLayer,
    gtag: undefined,
  });
  vi.resetModules();
  const mod = await import("./analytics-events");
  return { mod, fbq, umamiTrack, dataLayer };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("Lead do grupo não pode virar encomenda no painel", () => {
  it("entrar no grupo manda 'entrou-no-grupo' para o Umami, nunca 'encomenda-enviada'", async () => {
    const { mod, umamiTrack } = await carregarComEspioes();
    mod.trackLead("grupo_whatsapp", 0);
    await vi.advanceTimersByTimeAsync(2000);

    const nomes = (umamiTrack.mock.calls as Chamada[]).map((c) => c[0]);
    expect(nomes).toContain("entrou-no-grupo");
    expect(nomes).not.toContain("encomenda-enviada");
  });

  it("encomenda continua mandando 'encomenda-enviada' — zero regressão", async () => {
    const { mod, umamiTrack } = await carregarComEspioes();
    mod.trackLead("encomenda", 120);
    await vi.advanceTimersByTimeAsync(2000);

    const nomes = (umamiTrack.mock.calls as Chamada[]).map((c) => c[0]);
    expect(nomes).toContain("encomenda-enviada");
    expect(nomes).not.toContain("entrou-no-grupo");
  });

  it("encomenda do empório também segue como encomenda", async () => {
    const { mod, umamiTrack } = await carregarComEspioes();
    mod.trackLead("encomenda_emporio", 80);
    await vi.advanceTimersByTimeAsync(2000);

    expect((umamiTrack.mock.calls as Chamada[]).map((c) => c[0])).toContain("encomenda-enviada");
  });
});

describe("o que o Meta recebe", () => {
  it("as três conversões chegam como Lead, distinguidas pelo content_name", async () => {
    for (const label of ["encomenda", "encomenda_emporio", "grupo_whatsapp"] as const) {
      const { mod, fbq } = await carregarComEspioes();
      mod.trackLead(label, 0);
      await vi.advanceTimersByTimeAsync(2000);

      const lead = (fbq.mock.calls as Chamada[]).find((c) => c[0] === "track" && c[1] === "Lead");
      expect(lead, label).toBeTruthy();
      expect((lead![2] as { content_name: string }).content_name).toBe(label);
    }
  });

  /**
   * Entrar num grupo não é venda. Um valor inventado aqui ensinaria o Meta a otimizar por
   * dinheiro que não existe, e o relatório de retorno do anúncio ficaria fantasioso.
   */
  it("o grupo vai com valor zero, não com preço de chute", async () => {
    const { mod, fbq } = await carregarComEspioes();
    mod.trackLead("grupo_whatsapp", 0);
    await vi.advanceTimersByTimeAsync(2000);

    const lead = (fbq.mock.calls as Chamada[]).find((c) => c[0] === "track" && c[1] === "Lead");
    expect((lead![2] as { value: number }).value).toBe(0);
  });

  /**
   * O eventID existe para o Meta deduplicar o evento do navegador com o que o servidor
   * manda pela API de Conversões. O grupo não tem id de pedido e não tem envio pelo
   * servidor — mandar um eventID inventado criaria deduplicação contra nada.
   */
  it("sem id de pedido, nenhum eventID é inventado", async () => {
    const { mod, fbq } = await carregarComEspioes();
    mod.trackLead("grupo_whatsapp", 0);
    await vi.advanceTimersByTimeAsync(2000);

    const lead = (fbq.mock.calls as Chamada[]).find((c) => c[0] === "track" && c[1] === "Lead")!;
    expect(lead.length).toBe(3);
  });

  it("com id de pedido, o eventID acompanha — para deduplicar com o servidor", async () => {
    const { mod, fbq } = await carregarComEspioes();
    mod.trackLead("encomenda", 120, "abc123");
    await vi.advanceTimersByTimeAsync(2000);

    const lead = (fbq.mock.calls as Chamada[]).find((c) => c[0] === "track" && c[1] === "Lead")!;
    expect(lead[3]).toEqual({ eventID: "lead-abc123" });
  });
});
