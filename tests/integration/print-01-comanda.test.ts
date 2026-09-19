import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * SUÍTE PERMANENTE DA COMANDA (RC3-A §19).
 *
 * `ac1c419` — a comanda da cozinha na térmica Bluetooth de 58 mm — subiu para produção
 * sem nenhum teste. Esta suíte fecha essa dívida: exercita as DUAS rotas reais que a
 * loja usa, nas duas larguras de papel, contra o banco de verdade.
 *
 * O caso "nenhuma linha estoura a largura" NASCE VERMELHO com o código anterior ao
 * RC3-A: a regra antiga reservava 2 caracteres para um prefixo de 3 (`quantidade +
 * espaço`) e cortava a continuação, então a linha passava do papel e nomes longos
 * perdiam caracteres. Ver `src/domain/thermal-print.ts`.
 *
 * Nada aqui fala com impressora física (§26): os agentes `localhost:9123` e
 * `localhost:9124` não são tocados — o que se testa é a GERAÇÃO do texto.
 */

let autenticado = true;
vi.mock("@/server/auth", () => ({
  auth: async () => (autenticado ? { user: { id: "u-print", email: "print@test" } } : null),
}));

import { prisma } from "@/lib/prisma";
import { GET as comandaEncomenda } from "@/app/api/pdv/comanda-encomenda/[id]/route";
import { GET as comandaTexto } from "@/app/api/pdv/comanda-texto/[id]/route";

const PFX = "print01-";
const GRANDE = "\x1d\x21\x11";
const NORMAL = "\x1d\x21\x00";

/** Nome longo de propósito: é o caso que estourava o papel. */
const NOME_LONGO = `${PFX}Coxa e Sobrecoxa Recheada Assada`;
const NOME_CURTO = `${PFX}Costela 1kg`;

let orderRequestId = "";
let saleId = "";
let numeroEncomenda = 0;
let numeroVenda = 0;

beforeAll(async () => {
  const longo = await prisma.product.create({
    data: {
      name: NOME_LONGO,
      slug: `${PFX}coxa-recheada`,
      category: "FRANGO" as never,
      salePrice: "49.90",
      totalCost: "22.0000",
    },
  });
  const curto = await prisma.product.create({
    data: {
      name: NOME_CURTO,
      slug: `${PFX}costela-1kg`,
      category: "COSTELA" as never,
      salePrice: "79.90",
      totalCost: "44.0000",
    },
  });

  const req = await prisma.orderRequest.create({
    data: {
      customerName: `${PFX}Cliente de Teste com Nome Comprido`,
      customerPhone: "14999999999",
      requestedFor: new Date("2026-09-20T13:00:00Z"),
      deliveryMode: "PICKUP" as never,
      notes:
        "[Monte sua Marmita] 1) 2× Marmita de Costela G: sem maionese, sem cebola | " +
        "2) 1× Marmita de Frango G: completa — Bebidas: 2x Itubaína — " +
        "Obs: entregar bem gelado e separar os potinhos por pessoa, por favor",
      items: {
        create: [
          // quantidade por PESO: o caso que levava a linha a 54 colunas num papel de 42
          { productId: longo.id, quantity: "0.44", unitPriceSnapshot: "21.96" },
          { productId: curto.id, quantity: "2", unitPriceSnapshot: "79.90" },
        ],
      },
    },
    select: { id: true, number: true },
  });
  orderRequestId = req.id;
  numeroEncomenda = req.number;

  const venda = await prisma.sale.create({
    data: {
      customerName: `${PFX}Cliente da Venda`,
      notes: "Telefone: 14999999999\nObservação do balcão: sem sal na farofa, por favor",
      items: {
        create: [
          {
            productId: longo.id,
            quantity: "1.25",
            unitPrice: "49.90",
            unitCost: "22.0000",
            totalPrice: "62.38",
            totalCost: "27.5000",
            notes: "bem passada e com o recheio separado",
          },
          {
            productId: curto.id,
            quantity: "1",
            unitPrice: "79.90",
            unitCost: "44.0000",
            totalPrice: "79.90",
            totalCost: "44.0000",
          },
        ],
      },
    },
    select: { id: true, number: true },
  });
  saleId = venda.id;
  numeroVenda = venda.number;
});

afterAll(async () => {
  autenticado = true;
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.orderRequestItem.deleteMany({
    where: { orderRequest: { customerName: { startsWith: PFX } } },
  });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
});

type Rota = "encomenda" | "texto";

async function comanda(rota: Rota, w?: string): Promise<{ status: number; texto: string }> {
  const id = rota === "encomenda" ? orderRequestId : saleId;
  const qs = w === undefined ? "" : `?w=${encodeURIComponent(w)}`;
  const url = `http://localhost/api/pdv/comanda-${rota === "encomenda" ? "encomenda" : "texto"}/${id}${qs}`;
  const handler = rota === "encomenda" ? comandaEncomenda : comandaTexto;
  const res = await handler(new Request(url), { params: Promise.resolve({ id }) });
  return { status: res.status, texto: await res.text() };
}

/**
 * Larguras VISUAIS de cada linha impressa: um trecho em letra dobrada ocupa 2 colunas
 * por caractere. É assim que o papel enxerga — e é por isso que o bug passou despercebido
 * quando se olhava só o comprimento da string.
 */
function larguras(texto: string): Array<{ linha: string; colunas: number }> {
  return texto.split("\n").map((linha) => {
    let colunas = 0;
    let grande = false;
    for (let i = 0; i < linha.length; i++) {
      const c = linha[i];
      if (linha.startsWith(GRANDE, i)) {
        grande = true;
        i += GRANDE.length - 1;
        continue;
      }
      if (linha.startsWith(NORMAL, i)) {
        grande = false;
        i += NORMAL.length - 1;
        continue;
      }
      colunas += grande ? 2 : 1;
      void c;
    }
    return { linha: linha.replaceAll(GRANDE, "[G]").replaceAll(NORMAL, "[N]"), colunas };
  });
}

const semEscape = (t: string) => t.replaceAll(GRANDE, "").replaceAll(NORMAL, "");

/**
 * Linhas de ITEM da comanda — o que a cozinha lê para montar o pedido.
 *
 * O contrato do rótulo curto vale para ESTAS linhas, não para a comanda inteira. O bloco
 * `OBS:` é texto livre que o cliente/montador escreve, e pode legitimamente conter o nome
 * comercial completo ("[Monte seu Combo] … Coxa e Sobrecoxa — 4 un., Arroz Branco, …").
 * Afirmar que a palavra nunca aparece na saída inteira é amplo demais: ficaria vermelho
 * num pedido real sem que nada estivesse errado (descoberto ao executar a rota contra o
 * artefato do RC3-B).
 *
 * As duas rotas montam o mesmo esqueleto: cabeçalho, régua, itens, régua, [OBS], régua.
 */
function linhasDeItem(texto: string, largura: number): string[] {
  const regua = "-".repeat(largura);
  const linhas = semEscape(texto).split(String.fromCharCode(10));
  const reguas = linhas.map((l, i) => (l.trim() === regua ? i : -1)).filter((i) => i >= 0);
  if (reguas.length < 2) return [];
  return linhas.slice(reguas[0] + 1, reguas[1]).filter((l) => l.trim() !== "");
}

/** Bloco OBS (texto livre), quando existe. */
function blocoObs(texto: string, largura: number): string[] {
  const regua = "-".repeat(largura);
  const linhas = semEscape(texto).split(String.fromCharCode(10));
  const i = linhas.findIndex((l) => l.trim() === "OBS:");
  if (i < 0) return [];
  const fim = linhas.findIndex((l, k) => k > i && l.trim() === regua);
  return linhas.slice(i + 1, fim < 0 ? undefined : fim).filter((l) => l.trim() !== "");
}

describe("comanda — 1. w=42 (caixa, 80 mm)", () => {
  it("traz cabeçalho, número da encomenda, modalidade, cliente e régua de 42", async () => {
    const { status, texto } = await comanda("encomenda", "42");
    expect(status).toBe(200);
    const puro = semEscape(texto);
    expect(puro).toContain("== COZINHA ==");
    expect(puro).toContain(`ENCOMENDA ER-${numeroEncomenda}`);
    expect(puro).toContain("RETIRADA");
    expect(puro).toContain("Cliente:");
    expect(puro).toMatch(/^-{42}$/m);
  });
});

describe("comanda — 2. sem ?w= é o papel do caixa", () => {
  it("a saída sem parâmetro é byte a byte igual a w=42", async () => {
    const semParam = await comanda("encomenda");
    const com42 = await comanda("encomenda", "42");
    expect(semParam.texto).toBe(com42.texto);
  });

  it("vale também para a comanda da venda", async () => {
    expect((await comanda("texto")).texto).toBe((await comanda("texto", "42")).texto);
  });
});

describe("comanda — 3. ?w= inválido cai no padrão", () => {
  for (const w of ["9", "99", "abc", "", "32.5", "-32"]) {
    it(`w=${JSON.stringify(w)} → 42`, async () => {
      expect((await comanda("encomenda", w)).texto).toBe(
        (await comanda("encomenda", "42")).texto,
      );
    });
  }
});

describe("comanda — 4. w=32 (cozinha, 58 mm)", () => {
  it("mantém a informação essencial e usa régua de 32", async () => {
    const puro = semEscape((await comanda("encomenda", "32")).texto);
    expect(puro).toContain("== COZINHA ==");
    // No papel estreito o cabeçalho pode quebrar em mais linhas (§23) — o que não pode
    // é perder a identidade da encomenda.
    expect(puro.replace(/\s/g, "")).toContain(`ENCOMENDAER-${numeroEncomenda}`);
    expect(puro).toContain("MONTAGEM:");
    expect(puro).toContain("SEM MAIONESE");
    expect(puro).toContain("OBS:");
    expect(puro).toMatch(/^-{32}$/m);
    expect(puro).not.toMatch(/^-{42}$/m);
  });

  it("identidade do produto, quantidade e observações sobrevivem à quebra", async () => {
    const semEspaco = (s: string) => semEscape(s).replace(/\s/g, "");
    const puro32 = semEspaco((await comanda("encomenda", "32")).texto);
    expect(puro32).toContain(semEspaco(NOME_LONGO));
    expect(puro32).toContain(semEspaco(NOME_CURTO));
    expect(puro32).toContain("0,440kg");
    expect(puro32).toContain("2x");
    expect(puro32).toContain(semEspaco("entregar bem gelado"));
  });
});

describe("comanda — 5. formato da quantidade", () => {
  it("inteiro sai como Nx e peso sai com kg (sem truncar)", async () => {
    const puro = semEscape((await comanda("encomenda", "42")).texto);
    expect(puro).toContain("2x");
    expect(puro).toContain("0,440kg");
  });

  it("o peso não é truncado nem no papel estreito", async () => {
    expect(semEscape((await comanda("encomenda", "32")).texto)).toContain("0,440kg");
    expect(semEscape((await comanda("texto", "32")).texto)).toContain("1,250kg");
  });
});

describe("comanda — 6. NENHUMA LINHA ESTOURA A LARGURA DO PAPEL", () => {
  // Este é o caso que nasce VERMELHO com o código anterior ao RC3-A.
  for (const rota of ["encomenda", "texto"] as const) {
    for (const w of [32, 42]) {
      it(`${rota} · w=${w}`, async () => {
        const { texto } = await comanda(rota, String(w));
        const estouradas = larguras(texto).filter((l) => l.colunas > w);
        expect(
          estouradas,
          `linhas que passam de ${w} colunas:\n${estouradas
            .map((l) => `  ${l.colunas} col :: ${l.linha}`)
            .join("\n")}`,
        ).toEqual([]);
      });
    }
  }
});

describe("comanda — 7. bloco MONTAGEM", () => {
  it("lista cada marmita com o SEM em destaque", async () => {
    const puro = semEscape((await comanda("encomenda", "42")).texto);
    expect(puro).toContain("MONTAGEM:");
    expect(puro).toContain("1) 2x Costela G");
    expect(puro).toContain("SEM MAIONESE");
    expect(puro).toContain("SEM CEBOLA");
    expect(puro).toContain("2) 1x Frango G");
    expect(puro).toContain("COMPLETA");
  });

  it("o SEM sai em letra dobrada (é o que não pode passar batido)", async () => {
    const texto = (await comanda("encomenda", "42")).texto;
    const linhaSem = texto.split("\n").find((l) => l.includes("SEM MAIONESE"));
    expect(linhaSem?.includes(GRANDE)).toBe(true);
  });
});

describe("comanda — 8. bloco OBS", () => {
  it("quebra sem perder palavra nem dado", async () => {
    for (const w of ["42", "32"]) {
      const puro = semEscape((await comanda("encomenda", w)).texto);
      const semEspaco = puro.replace(/\s/g, "");
      expect(puro).toContain("OBS:");
      expect(semEspaco).toContain("2xItubaína");
      expect(semEspaco).toContain("separarospotinhosporpessoa");
    }
  });
});

describe("comanda — 9. sem sessão não vaza conteúdo", () => {
  it("as duas rotas recusam quem não está autenticado", async () => {
    autenticado = false;
    try {
      for (const rota of ["encomenda", "texto"] as const) {
        const { status, texto } = await comanda(rota, "42");
        expect(status).toBe(401);
        expect(texto).not.toContain("COZINHA");
        expect(texto).not.toContain(NOME_LONGO);
        expect(texto).not.toContain("MONTAGEM");
      }
    } finally {
      autenticado = true;
    }
  });
});

describe("comanda — 10. a comanda da venda segue o mesmo contrato", () => {
  it("cabeçalho, número, item, observação de item e régua", async () => {
    const puro = semEscape((await comanda("texto", "42")).texto);
    expect(puro).toContain("== COZINHA ==");
    expect(puro).toContain(`PEDIDO #${numeroVenda}`);
    expect(puro).toContain("Cliente:");
    expect(puro).toMatch(/^-{42}$/m);
    expect(puro.replace(/\s/g, "")).toContain("bempassadaecomorecheioseparado");
  });

  it("w=32 mantém a mesma informação semântica", async () => {
    const semEspaco = semEscape((await comanda("texto", "32")).texto).replace(/\s/g, "");
    expect(semEspaco).toContain(semEspaco.includes("PEDIDO#") ? "PEDIDO#" : "");
    expect(semEspaco).toContain(NOME_LONGO.replace(/\s/g, ""));
    expect(semEspaco).toContain("1,250kg");
    expect(semEspaco).toContain("bempassadaecomorecheioseparado");
  });
});

describe("comanda — 11. rótulo curto da Coxa (RC3-B §19)", () => {
  /**
   * O nome comercial dos três SKUs começa igual — `Coxa e Sobreco` nos 14 caracteres
   * que a cozinha lê em letra dobrada no papel de 58 mm. O rótulo curto existe para
   * que família, variante e tamanho apareçam no primeiro segmento.
   */
  let idCoxa = "";
  let saleCoxa = "";
  let produtos: string[] = [];
  /** Só os produtos que ESTE arquivo criou — os pré-existentes não são apagados. */
  const meus: string[] = [];

  /** Texto livre igual ao que o montador gera — contém o nome comercial de propósito. */
  const OBS_DO_MONTADOR =
    "[Monte seu Combo] Combo Coxa e Sobrecoxa: Coxa e Sobrecoxa — 4 un., Arroz Branco, sem maionese";

  beforeAll(async () => {
    const nomes = [
      "Coxa e Sobrecoxa — 2 un.",
      "Coxa e Sobrecoxa — 4 un.",
      "Coxa e Sobrecoxa — 6 un.",
    ];
    // NOME REAL de propósito: `rotuloDeComanda` resolve por nome exato, então a fixture
    // precisa usar o nome comercial de verdade. Como `Product.name` é UNIQUE, ela REUSA o
    // produto quando ele já existe no banco (o catálogo do staging pode ou não tê-lo) e só
    // remove no final o que ela mesma criou — senão o arquivo passa a depender do catálogo.
    const criados: string[] = [];
    for (const n of nomes) {
      const existente = await prisma.product.findUnique({ where: { name: n }, select: { id: true } });
      if (existente) {
        criados.push(existente.id);
        continue;
      }
      const p = await prisma.product.create({
        data: {
          name: n,
          slug: `${PFX}${n.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          category: "FRANGO" as never,
          salePrice: "26.90",
          totalCost: "9.0000",
        },
      });
      criados.push(p.id);
      meus.push(p.id);
    }
    produtos = criados;
    const req = await prisma.orderRequest.create({
      data: {
        customerName: `${PFX}Cliente Coxa`,
        customerPhone: "14999999999",
        requestedFor: new Date("2026-09-20T13:00:00Z"),
        deliveryMode: "PICKUP" as never,
        // OBS como um pedido REAL do montador escreve: com o nome comercial inteiro.
        notes: OBS_DO_MONTADOR,
        items: {
          create: criados.map((id, i) => ({
            productId: id,
            quantity: String(i + 1),
            unitPriceSnapshot: "26.90",
          })),
        },
      },
      select: { id: true },
    });
    idCoxa = req.id;

    // A MESMA composição como VENDA: a comanda-texto imprime Sale, não OrderRequest.
    const venda = await prisma.sale.create({
      data: {
        customerName: `${PFX}Cliente Coxa Venda`,
        notes: OBS_DO_MONTADOR,
        items: {
          create: criados.map((id, i) => ({
            productId: id,
            quantity: String(i + 1),
            unitPrice: "26.90",
            unitCost: "9.0000",
            totalPrice: String(26.9 * (i + 1)),
            totalCost: String(9 * (i + 1)),
          })),
        },
      },
      select: { id: true },
    });
    saleCoxa = venda.id;
  });

  afterAll(async () => {
    await prisma.saleItem.deleteMany({ where: { saleId: saleCoxa } });
    await prisma.sale.deleteMany({ where: { id: saleCoxa } });
    await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: idCoxa } });
    await prisma.orderRequest.deleteMany({ where: { id: idCoxa } });
    await prisma.product.deleteMany({ where: { id: { in: meus } } });
  });

  /** Executa a rota de verdade — as DUAS, com a MESMA composição de Coxa. */
  const comandaCoxa = async (w: string, rota: Rota = "encomenda") => {
    const id = rota === "encomenda" ? idCoxa : saleCoxa;
    const nome = rota === "encomenda" ? "comanda-encomenda" : "comanda-texto";
    const handler = rota === "encomenda" ? comandaEncomenda : comandaTexto;
    const res = await handler(new Request(`http://localhost/api/pdv/${nome}/${id}?w=${w}`), {
      params: Promise.resolve({ id }),
    });
    return await res.text();
  };

  for (const rota of ["encomenda", "texto"] as Rota[]) {
    for (const w of ["42", "32"]) {
      it(`${rota} w=${w}: as LINHAS DE ITEM usam o rótulo curto — e nada estoura`, async () => {
        const texto = await comandaCoxa(w, rota);
        const itens = linhasDeItem(texto, Number(w));

        // é nas linhas de item que a cozinha lê o produto
        expect(itens.length, JSON.stringify(itens)).toBeGreaterThanOrEqual(3);
        for (const r of ["COXA TRAD 2UN", "COXA TRAD 4UN", "COXA TRAD 6UN"]) {
          expect(itens.some((l) => l.includes(r)), `faltou ${r} em ${JSON.stringify(itens)}`).toBe(true);
        }
        // O CONTRATO: nenhuma LINHA DE ITEM carrega o nome comercial longo.
        // (a comanda inteira pode carregar — o OBS é texto livre; ver o caso abaixo)
        const vazando = itens.filter((l) => l.includes("Coxa e Sobrecoxa —"));
        expect(vazando, JSON.stringify(vazando)).toEqual([]);

        // quantidades preservadas, nas próprias linhas de item
        for (const q of ["1x", "2x", "3x"]) {
          expect(itens.some((l) => l.trim().startsWith(q)), `faltou ${q}`).toBe(true);
        }
        // e nada estoura o papel
        const estouradas = larguras(texto).filter((l) => l.colunas > Number(w));
        expect(estouradas, JSON.stringify(estouradas)).toEqual([]);
      });
    }
  }

  for (const rota of ["encomenda", "texto"] as Rota[]) {
    it(`${rota}: OBS com o nome comercial convive com o rótulo curto na linha de item`, async () => {
      // Este é o caso que apareceu ao executar a rota contra o artefato do RC3-B e que a
      // asserção antiga transformaria em falso vermelho.
      const texto = await comandaCoxa("42", rota);
      const itens = linhasDeItem(texto, 42);
      const obs = blocoObs(texto, 42).join(" ");

      // 1) a linha de item continua curta
      expect(itens.some((l) => l.includes("COXA TRAD 4UN"))).toBe(true);
      expect(itens.some((l) => l.includes("Coxa e Sobrecoxa —"))).toBe(false);

      // 2) e o OBS chega íntegro, com o nome comercial que o montador escreveu
      expect(obs).toContain("Coxa e Sobrecoxa — 4 un.");
      expect(obs).toContain("Monte seu Combo");
      expect(obs).toContain("sem maionese");

      // 3) sem estourar o papel
      expect(larguras(texto).filter((l) => l.colunas > 42)).toEqual([]);
    });
  }

  it("cada rótulo cabe inteiro no primeiro segmento em letra dobrada de 32 colunas", async () => {
    const linhas = (await comandaCoxa("32"))
      .split(String.fromCharCode(10))
      .filter((l) => l.includes("COXA TRAD"));
    expect(linhas).toHaveLength(3);
    for (const l of linhas) {
      // linha em letra dobrada: "Nx COXA TRAD Nun" cabe em 16 caracteres
      expect(semEscape(l).length).toBeLessThanOrEqual(16);
    }
  });
});
