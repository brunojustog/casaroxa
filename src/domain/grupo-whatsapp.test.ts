import { describe, it, expect } from "vitest";
import {
  destinoDoGrupo,
  ehLinkDeGrupoValido,
  lerParametrosDoClique,
  limparParametro,
  rotuloDaOrigem,
} from "./grupo-whatsapp";

/**
 * O link do grupo vira um `Location:` que o navegador segue sem perguntar, e o valor vem de
 * um campo de texto do admin. Um endereço errado aí leva quem clicou no anúncio pago para
 * fora do nosso controle — por isso a checagem é estreita, e não "parece uma URL".
 */
describe("só link de grupo do WhatsApp serve como destino", () => {
  it("aceita o link real do grupo", () => {
    expect(ehLinkDeGrupoValido("https://chat.whatsapp.com/CdPPAzXe30qBmPupIbMcE0")).toBe(true);
  });

  it("aceita com espaço sobrando (copiar e colar deixa)", () => {
    expect(ehLinkDeGrupoValido("  https://chat.whatsapp.com/ABC123  ")).toBe(true);
    expect(destinoDoGrupo("  https://chat.whatsapp.com/ABC123  ")).toBe(
      "https://chat.whatsapp.com/ABC123",
    );
  });

  it("recusa vazio, nulo e indefinido — é o campo não preenchido", () => {
    for (const v of ["", "   ", null, undefined]) {
      expect(ehLinkDeGrupoValido(v), JSON.stringify(v)).toBe(false);
      expect(destinoDoGrupo(v)).toBeNull();
    }
  });

  it("recusa http sem segurança", () => {
    expect(ehLinkDeGrupoValido("http://chat.whatsapp.com/ABC123")).toBe(false);
  });

  /**
   * O caso que mais importa: outro domínio. Se alguém colar aqui um encurtador, um link de
   * campanha de terceiro ou um endereço digitado errado, o anúncio pago passa a mandar
   * gente para lá — e nós pagaríamos por isso sem ver.
   */
  it("recusa qualquer outro domínio, inclusive os parecidos", () => {
    for (const v of [
      "https://wa.me/5514999999999",
      "https://whatsapp.com/CdPPAzXe30",
      "https://chat.whatsapp.com.evil.test/ABC",
      "https://chatwhatsapp.com/ABC",
      "https://bit.ly/grupo",
      "javascript:alert(1)",
      "chat.whatsapp.com/ABC123",
    ]) {
      expect(ehLinkDeGrupoValido(v), v).toBe(false);
    }
  });

  it("recusa texto que não é URL", () => {
    expect(ehLinkDeGrupoValido("o link do grupo é esse aqui")).toBe(false);
  });

  it("recusa link absurdamente longo (o campo tem teto de 300)", () => {
    expect(ehLinkDeGrupoValido("https://chat.whatsapp.com/" + "a".repeat(400))).toBe(false);
  });
});

describe("parâmetros do clique, como o Meta manda", () => {
  const ler = (qs: string) => lerParametrosDoClique(new URL(`https://casaroxa.com.br/grupo/entrar${qs}`));

  it("lê origem e as três UTMs", () => {
    expect(
      ler("?origem=topo&utm_source=meta&utm_medium=cpc&utm_campaign=grupo-novembro"),
    ).toEqual({
      origem: "topo",
      utmSource: "meta",
      utmMedium: "cpc",
      utmCampaign: "grupo-novembro",
    });
  });

  it("sem querystring nenhuma, tudo nulo — e isso não é erro", () => {
    expect(ler("")).toEqual({
      origem: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
    });
  });

  it("parâmetro vazio vira nulo, não string vazia", () => {
    expect(ler("?origem=&utm_source=   ").origem).toBeNull();
    expect(ler("?origem=&utm_source=   ").utmSource).toBeNull();
  });

  it("o que vem de fora não entra inteiro no banco", () => {
    const gigante = "x".repeat(500);
    expect(limparParametro(gigante)!.length).toBe(120);
  });

  it("aceita utm_source que a gente nunca viu — campanha nova não pode sumir da conta", () => {
    expect(ler("?utm_source=alguma_coisa_nova").utmSource).toBe("alguma_coisa_nova");
  });
});

describe("rótulo da origem no relatório", () => {
  it("as origens que nós colocamos no site aparecem pelo nome", () => {
    for (const o of ["topo", "final", "sorteio", "rodape"]) {
      expect(rotuloDaOrigem(o)).toBe(o);
    }
  });

  /**
   * `origem` é querystring: qualquer um inventa. Sem agrupar o desconhecido, um robô
   * criaria uma linha nova no relatório a cada chute e o Bruno não enxergaria mais o que
   * importa.
   */
  it("origem inventada cai em 'outra', sem poluir o relatório", () => {
    expect(rotuloDaOrigem("sei-la-o-que")).toBe("outra");
    expect(rotuloDaOrigem("<script>")).toBe("outra");
  });

  it("sem origem é dito como tal, não somado a 'outra'", () => {
    expect(rotuloDaOrigem(null)).toBe("sem origem");
    expect(rotuloDaOrigem(undefined)).toBe("sem origem");
  });
});
