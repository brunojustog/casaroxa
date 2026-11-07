import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { GET } from "@/app/(site)/grupo/entrar/route";
import { lerRelatorioDeCliques } from "@/server/services/grupo-clicks.service";

/**
 * `/grupo/entrar` — a rota que o anúncio do Meta acaba usando.
 *
 * Duas coisas precisam ser verdade ao mesmo tempo, e elas competem:
 *   1. quem clicou PRECISA chegar no grupo, mesmo que algo nosso falhe;
 *   2. o clique PRECISA ser contado, porque é ele que vira custo por entrada.
 *
 * Quando as duas não podem ser atendidas, a entrada ganha: é melhor perder uma linha de
 * relatório do que barrar alguém que veio de anúncio pago.
 */
const LINK = "https://chat.whatsapp.com/CdPPAzXe30qBmPupIbMcE0";

const chamar = (qs = "") =>
  GET(new Request(`https://casaroxa.com.br/grupo/entrar${qs}`, {
    headers: { "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250) + 1}` },
  }));

async function definirLink(url: string | null) {
  await prisma.settings.upsert({
    where: { id: 1 },
    update: { promoWhatsappGroupUrl: url },
    create: { id: 1, promoWhatsappGroupUrl: url },
  });
}

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
});

beforeEach(async () => {
  await prisma.groupLinkClick.deleteMany();
  await prisma.rateLimitHit.deleteMany({ where: { scope: "grupo-entrar" } }).catch(() => {});
});

afterAll(async () => {
  await prisma.groupLinkClick.deleteMany();
  await definirLink(null);
  await prisma.$disconnect();
});

describe("com o link configurado", () => {
  beforeEach(() => definirLink(LINK));

  it("responde 302 para o grupo", async () => {
    const res = await chamar("?origem=topo");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(LINK);
  });

  it("registra o clique com a origem", async () => {
    await chamar("?origem=topo");
    const [c] = await prisma.groupLinkClick.findMany();
    expect(c.origem).toBe("topo");
  });

  it("guarda as três UTMs da campanha", async () => {
    await chamar("?origem=final&utm_source=meta&utm_medium=cpc&utm_campaign=grupo-novembro");
    const [c] = await prisma.groupLinkClick.findMany();
    expect({ ...c, id: null, createdAt: null }).toMatchObject({
      origem: "final",
      utmSource: "meta",
      utmMedium: "cpc",
      utmCampaign: "grupo-novembro",
    });
  });

  it("sem querystring ainda conta o clique — só não sabe de onde veio", async () => {
    await chamar();
    const [c] = await prisma.groupLinkClick.findMany();
    expect(c.origem).toBeNull();
    expect(c.utmSource).toBeNull();
  });

  /**
   * A tabela é de contagem, não de rastreio de pessoa. Se um dia alguém acrescentar IP ou
   * telefone aqui, este teste cai — e é para cair.
   */
  it("NÃO grava nada que identifique a pessoa", async () => {
    await chamar("?origem=topo&utm_source=meta");
    const [c] = await prisma.groupLinkClick.findMany();
    expect(Object.keys(c).sort()).toEqual(
      ["createdAt", "id", "origem", "utmCampaign", "utmMedium", "utmSource"].sort(),
    );
  });
});

describe("sem o link configurado", () => {
  it("manda de volta para /grupo, que explica a manutenção", async () => {
    await definirLink(null);
    const res = await chamar("?origem=topo");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/grupo");
    expect(res.headers.get("location")).not.toContain("chat.whatsapp.com");
  });

  it("não conta clique quando não houve entrada no grupo", async () => {
    await definirLink(null);
    await chamar("?origem=topo");
    expect(await prisma.groupLinkClick.count()).toBe(0);
  });

  /**
   * Link inválido no campo (digitado errado, colado de outro lugar) não pode virar
   * redirecionamento para fora: o anúncio é pago e mandaria gente para onde ninguém viu.
   */
  it("link de outro domínio é tratado como ausente", async () => {
    await definirLink("https://bit.ly/qualquer-coisa");
    const res = await chamar("?origem=topo");
    expect(res.headers.get("location")).toContain("/grupo");
    expect(await prisma.groupLinkClick.count()).toBe(0);
  });
});

describe("o relatório conta o que aconteceu", () => {
  beforeEach(() => definirLink(LINK));

  it("separa por origem e por utm_source", async () => {
    await chamar("?origem=topo&utm_source=meta");
    await chamar("?origem=topo&utm_source=meta");
    await chamar("?origem=sorteio");

    const r = await lerRelatorioDeCliques();
    expect(r.total7).toBe(3);
    expect(r.total30).toBe(3);
    expect(r.porOrigem30).toEqual([
      { chave: "topo", total: 2 },
      { chave: "sorteio", total: 1 },
    ]);
    expect(r.porUtmSource30).toEqual([
      { chave: "meta", total: 2 },
      { chave: "sem utm_source", total: 1 },
    ]);
  });

  it("clique antigo sai da janela de 7 dias mas continua nos 30", async () => {
    await chamar("?origem=topo");
    const [c] = await prisma.groupLinkClick.findMany();
    await prisma.groupLinkClick.update({
      where: { id: c.id },
      data: { createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) },
    });

    const r = await lerRelatorioDeCliques();
    expect(r.total7).toBe(0);
    expect(r.total30).toBe(1);
  });
});
