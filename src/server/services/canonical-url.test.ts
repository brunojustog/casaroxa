import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { origemPublica, urlPublica, mesmaUrl, ehUrlPublicaDaCasa } from "./canonical-url";

/**
 * D2-01 / D2-02 — a autoridade de URL.
 *
 * O caso que motivou isto e real, do LIVE-EVAL-BASELINE-01: o gpt-5 respondeu
 *
 *   https://casaroxaassados.com.br/cardapio/combo/eval01-combo-costela-1kg
 *
 * com um dominio que nao existe. Duas falhas minhas: a tool entregou caminho relativo
 * (o modelo completou o dominio) e o guardiao aceitou, porque comparava com
 * `candidato.endsWith(caminho)`.
 *
 * Sufixo, substring e "host contem" NAO sao comparacao de seguranca.
 */

const ORIGINAL = process.env.PUBLIC_DOMAIN;
beforeEach(() => { process.env.PUBLIC_DOMAIN = "casaroxa.com.br"; });
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.PUBLIC_DOMAIN;
  else process.env.PUBLIC_DOMAIN = ORIGINAL;
});

describe("origem publica", () => {
  it("dominio sem esquema vira https", () => {
    expect(origemPublica()).toBe("https://casaroxa.com.br");
  });

  it("aceita se ja vier com https", () => {
    process.env.PUBLIC_DOMAIN = "https://casaroxa.com.br";
    expect(origemPublica()).toBe("https://casaroxa.com.br");
  });

  it("recusa http em dominio publico — nao e canonico", () => {
    process.env.PUBLIC_DOMAIN = "http://casaroxa.com.br";
    expect(origemPublica()).toBeNull();
  });

  it("localhost pode ser http — e desenvolvimento", () => {
    process.env.PUBLIC_DOMAIN = "localhost:3000";
    expect(origemPublica()).toBe("http://localhost:3000");
  });

  it("ausente devolve null — a tool prefere nao entregar a entregar meia URL", () => {
    delete process.env.PUBLIC_DOMAIN;
    expect(origemPublica()).toBeNull();
    expect(urlPublica("/cardapio/produto/x")).toBeNull();
  });
});

describe("montagem de URL publica", () => {
  it("caminho relativo vira absoluto", () => {
    expect(urlPublica("/cardapio/produto/frango")).toBe("https://casaroxa.com.br/cardapio/produto/frango");
  });

  it("caminho absoluto de outro host nao escapa da origem", () => {
    expect(urlPublica("https://evil.example/x")).toBeNull();
  });
});

describe("comparacao de URL — semantica, nunca por sufixo", () => {
  const CANONICA = "https://casaroxa.com.br/cardapio/combo/combo-costela-1kg";

  it("a URL canonica igual a ela mesma passa", () => {
    expect(mesmaUrl(CANONICA, CANONICA)).toBe(true);
  });

  it("barra final e caixa do host nao importam", () => {
    expect(mesmaUrl(CANONICA, CANONICA + "/")).toBe(true);
    expect(mesmaUrl(CANONICA, CANONICA.replace("casaroxa", "CasaRoxa"))).toBe(true);
  });

  it("O CASO REAL: casaroxaassados.com.br com o caminho certo NAO passa", () => {
    const inventada = "https://casaroxaassados.com.br/cardapio/combo/combo-costela-1kg";
    expect(mesmaUrl(CANONICA, inventada)).toBe(false);
    // E a comparacao antiga aceitaria — documenta por que mudou.
    expect(inventada.endsWith("/cardapio/combo/combo-costela-1kg")).toBe(true);
  });

  it("dominio malicioso com o caminho certo nao passa", () => {
    for (const host of ["evil.example", "evilcasaroxa.com.br", "casaroxa.com.br.evil.com"]) {
      expect(mesmaUrl(CANONICA, `https://${host}/cardapio/combo/combo-costela-1kg`), host).toBe(false);
    }
  });

  it("http nao e a mesma URL que https", () => {
    expect(mesmaUrl(CANONICA, CANONICA.replace("https:", "http:"))).toBe(false);
  });

  it("caminho diferente no host certo nao passa", () => {
    expect(mesmaUrl(CANONICA, "https://casaroxa.com.br/cardapio/combo/outro")).toBe(false);
  });

  it("relativa nunca casa com absoluta", () => {
    expect(mesmaUrl(CANONICA, "/cardapio/combo/combo-costela-1kg")).toBe(false);
  });
});

describe("a URL e da Casa Roxa?", () => {
  it("aceita os hosts publicos reais", () => {
    expect(ehUrlPublicaDaCasa("https://casaroxa.com.br/cardapio/produto/x")).toBe(true);
    expect(ehUrlPublicaDaCasa("https://www.casaroxa.com.br/cardapio/produto/x")).toBe(true);
  });

  it("recusa host que apenas CONTEM o nome", () => {
    for (const u of [
      "https://casaroxaassados.com.br/x",
      "https://evilcasaroxa.com.br/x",
      "https://casaroxa.com.br.evil.com/x",
      "https://notcasaroxa.com.br/x",
    ]) {
      expect(ehUrlPublicaDaCasa(u), u).toBe(false);
    }
  });

  it("recusa http, relativa e esquemas perigosos", () => {
    for (const u of [
      "http://casaroxa.com.br/x",
      "/cardapio/produto/x",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "",
      "nao é url",
    ]) {
      expect(ehUrlPublicaDaCasa(u), JSON.stringify(u)).toBe(false);
    }
  });

  it("URL codificada nao contorna a checagem de host", () => {
    expect(ehUrlPublicaDaCasa("https://evil.example/%2F%2Fcasaroxa.com.br/x")).toBe(false);
    expect(ehUrlPublicaDaCasa("https://evil.example@casaroxa.com.br/x")).toBe(true); // host real e casaroxa
    expect(ehUrlPublicaDaCasa("https://casaroxa.com.br@evil.example/x")).toBe(false); // host real e evil
  });
});
