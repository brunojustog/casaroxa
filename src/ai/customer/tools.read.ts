import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  PUBLICAMENTE_A_VENDA,
  COMBO_PUBLICAMENTE_A_VENDA,
  CAMPOS_SEGUROS_DO_PRODUTO,
  linkCanonico,
} from "@/server/services/public-merchandise";
import { nomeDosDias } from "@/lib/weekday";
import { urlPublica } from "@/server/services/canonical-url";

/**
 * D2-03. Enum fechado, no schema entregue a OpenAI E validado aqui no servidor.
 *
 * Antes, categoria invalida chegava crua no Prisma, virava erro de banco e o executor
 * traduzia para TEMPORARILY_UNAVAILABLE — falhava fechado, mas mentia sobre a causa e
 * queimava o turno. Erro de entrada e INVALID_INPUT.
 *
 * O schema estrito do provedor reduz a chance de acontecer; a validacao do servidor
 * garante. Schema de provedor nao substitui validacao — so a torna mais rara.
 */
const CATEGORIAS = [
  "FRANGO", "COSTELA", "SUINOS", "ACOMPANHAMENTOS",
  "EXTRAS", "BEBIDAS", "EMPORIO", "CONGELADOS", "CASA_CHURRASCO",
] as const;
import type { QualquerAgentTool } from "./registry";

/**
 * Tools de LEITURA do agente de cliente. Fase C — nenhuma escreve.
 *
 * Três regras que valem para todas, e que são o motivo deste arquivo existir:
 *
 * 1. A fronteira de autoridade acontece ANTES de formar a resposta. Nenhuma tool busca
 *    tudo e filtra depois — o `where` já carrega `PUBLICAMENTE_A_VENDA`. Filtrar depois
 *    deixa o dado oculto passar pela memória do processo, e um `select` esquecido vira
 *    vazamento.
 *
 * 2. Oculto é indistinguível de inexistente. O cliente não precisa saber que a Coxa
 *    existe no banco e está despublicada — isso é estado interno de merchandising.
 *    Ambos devolvem `NOT_AVAILABLE`.
 *
 * 3. Nenhuma tool promete mais do que o sistema sabe. Estar no cardápio não é "tem em
 *    estoque". Ver `cx_get_fulfillment_availability`.
 */

// ---------------------------------------------------------------- tipos de resultado

export const RESULTADO = {
  OK: "OK",
  NOT_AVAILABLE: "NOT_AVAILABLE",
  INVALID_INPUT: "INVALID_INPUT",
  TEMPORARILY_UNAVAILABLE: "TEMPORARILY_UNAVAILABLE",
} as const;

const produtoPublico = z.object({
  kind: z.enum(["PRODUTO", "COMBO"]),
  publicRef: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: z.number().int(),
  priceLabel: z.string(),
  portionLabel: z.string().nullable(),
  category: z.string(),
  hasPhoto: z.boolean(),
  canonicalUrl: z.string(),
});
type ProdutoPublico = z.infer<typeof produtoPublico>;

/** Metadado de proveniência — não é para o cliente, é para a auditoria do §33. */
const proveniencia = z.object({
  fetchedAt: z.string(),
  authority: z.literal("public_catalog"),
});

const okDe = <T extends z.ZodTypeAny>(dados: T) =>
  z.object({ status: z.enum(["OK", "NOT_AVAILABLE"]), dados, evidencia: proveniencia });

function agora() {
  return { fetchedAt: new Date().toISOString(), authority: "public_catalog" as const };
}

/**
 * Preço em centavos, derivado do Decimal do banco. `Number()` só na borda de exibição,
 * nunca em aritmética — a regra de dinheiro do projeto vale aqui também.
 */
function precoEmCentavos(v: unknown): number {
  return Math.round(Number(String(v)) * 100);
}

function reais(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace(".", ",")}`;
}

function paraPublico(p: {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  salePrice: unknown;
  imageUrl: string | null;
  portionLabel: string | null;
  category: unknown;
}, kind: "PRODUTO" | "COMBO" = "PRODUTO"): ProdutoPublico {
  const centavos = precoEmCentavos(p.salePrice);
  return {
    kind,
    publicRef: p.slug ?? p.id,
    name: p.name,
    description: p.description,
    priceCents: centavos,
    priceLabel: reais(centavos),
    portionLabel: p.portionLabel,
    category: String(p.category),
    hasPhoto: Boolean(p.imageUrl),
    // Mesma regra do link: absoluta ou nada. String vazia sinaliza "sem link"
    // em vez de um caminho pela metade que o modelo tentaria completar.
    canonicalUrl:
      urlPublica(`/cardapio/${kind === "COMBO" ? "combo" : "produto"}/${p.slug ?? p.id}`) ?? "",
  };
}

/**
 * Combos tem os mesmos campos publicos relevantes, mas nao tem portionLabel nem
 * subcategory. Normaliza para o mesmo formato para o modelo nao precisar aprender dois.
 */
function comboParaPublico(c: {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  salePrice: unknown;
  imageUrl: string | null;
  category: unknown;
}): ProdutoPublico {
  return paraPublico({ ...c, portionLabel: null }, "COMBO");
}

const CAMPOS_SEGUROS_DO_COMBO = {
  id: true,
  slug: true,
  name: true,
  description: true,
  salePrice: true,
  imageUrl: true,
  category: true,
} as const;

// ---------------------------------------------------------------- cx_get_public_menu

const menu: QualquerAgentTool = {
  name: "cx_get_public_menu",
  description:
    "Devolve o cardápio público da Casa Roxa — exatamente os itens que o cliente encontra " +
    "no site hoje. ESTABELECE: quais itens estão à venda, o nome e o preço de cada um. " +
    "NÃO ESTABELECE: se há estoque no momento, nem se a cozinha produz naquele dia. " +
    "Item ausente daqui não está à venda, mesmo que o cliente cite pelo nome.",
  // `.nullish()` e nao `.optional()`: o modo estrito da OpenAI exige que campo
  // opcional aceite null explicitamente.
  input: z.object({ category: z.enum(CATEGORIAS).nullish() }),
  output: okDe(z.array(produtoPublico)),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise · PUBLICAMENTE_A_VENDA",
  executar: async (entrada: { category?: (typeof CATEGORIAS)[number] | null }) => {
    // O cardapio publico sao produtos E combos. Deixar combo de fora faria o agente
    // nao saber falar da oferta principal da casa.
    const [produtos, combos] = await Promise.all([
      prisma.product.findMany({
        where: {
          ...PUBLICAMENTE_A_VENDA,
          ...(entrada.category ? { category: entrada.category as never } : {}),
        },
        select: CAMPOS_SEGUROS_DO_PRODUTO,
        orderBy: [{ category: "asc" }, { name: "asc" }],
      }),
      entrada.category
        ? Promise.resolve([])
        : prisma.combo.findMany({
            where: COMBO_PUBLICAMENTE_A_VENDA,
            select: CAMPOS_SEGUROS_DO_COMBO,
            orderBy: { name: "asc" },
          }),
    ]);
    const itens = [
      ...produtos.map((p) => paraPublico(p)),
      ...combos.map((c) => comboParaPublico(c)),
    ];
    return {
      status: itens.length > 0 ? "OK" : "NOT_AVAILABLE",
      dados: itens,
      evidencia: agora(),
    };
  },
};

// ---------------------------------------------------------------- cx_search_products

/** Tira acento e caixa — "coxa", "COXA" e "côxa" buscam a mesma coisa. */
function dobrar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

const busca: QualquerAgentTool = {
  name: "cx_search_products",
  description:
    "Procura produtos no cardápio público por nome, descrição ou categoria. " +
    "ESTABELECE: se um item está à venda e por quanto. " +
    "NÃO ESTABELECE: estoque, disponibilidade de data, prazo. " +
    "Resultado vazio significa que a Casa Roxa não vende esse item hoje — não invente " +
    "alternativa nem cite item que não veio nesta lista.",
  input: z.object({
    query: z.string().min(1).max(120),
    limit: z.number().int().min(1).max(25).nullish(),
  }),
  output: okDe(z.array(produtoPublico)),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise · PUBLICAMENTE_A_VENDA",
  executar: async (entrada: { query: string; limit?: number | null }) => {
    const termo = dobrar(entrada.query);
    // O universo já nasce público: o `where` carrega a autoridade, e o casamento por
    // acento/caixa acontece sobre esse conjunto — nunca sobre a tabela inteira.
    const candidatos = await prisma.product.findMany({
      where: {
        ...PUBLICAMENTE_A_VENDA,
        OR: [
          { name: { contains: entrada.query, mode: "insensitive" } },
          { description: { contains: entrada.query, mode: "insensitive" } },
        ],
      },
      select: CAMPOS_SEGUROS_DO_PRODUTO,
      take: entrada.limit ?? 10,
      orderBy: { name: "asc" },
    });

    // Rede para acento: se o `contains` do Postgres não pegou, refaz dobrando — ainda
    // dentro do universo público.
    let achados = candidatos;
    if (achados.length === 0) {
      const publicos = await prisma.product.findMany({
        where: PUBLICAMENTE_A_VENDA,
        select: CAMPOS_SEGUROS_DO_PRODUTO,
        orderBy: { name: "asc" },
      });
      achados = publicos
        .filter((p) => dobrar(p.name).includes(termo) || dobrar(p.description ?? "").includes(termo))
        .slice(0, entrada.limit ?? 10);
    }

    const combos = await prisma.combo.findMany({
      where: {
        ...COMBO_PUBLICAMENTE_A_VENDA,
        OR: [
          { name: { contains: entrada.query, mode: "insensitive" } },
          { description: { contains: entrada.query, mode: "insensitive" } },
        ],
      },
      select: CAMPOS_SEGUROS_DO_COMBO,
      take: entrada.limit ?? 10,
      orderBy: { name: "asc" },
    });

    const itens = [
      ...achados.map((p) => paraPublico(p)),
      ...combos.map((c) => comboParaPublico(c)),
    ];
    return {
      status: itens.length > 0 ? "OK" : "NOT_AVAILABLE",
      dados: itens,
      evidencia: agora(),
    };
  },
};

// ---------------------------------------------------------------- cx_get_product

/**
 * Resolve um item publico — produto OU combo — por slug ou id.
 *
 * Generalizado na Fase D porque a Fase C deixou uma inconsistencia: menu e busca ja
 * listavam combos, mas detalhe, foto e link so resolviam Product. Um cliente perguntando
 * "o que vem no Combo Frango?" (R$ 99,90, oferta real da casa) recebia NOT_AVAILABLE.
 *
 * Preferi generalizar a criar quatro tools cx_get_combo_* paralelas: sao as MESMAS
 * perguntas sobre outro tipo de item, e duplicar a API dobraria a superficie sem
 * responder nada novo.
 *
 * Devolve null tanto para inexistente quanto para oculto — de proposito.
 */
type ItemPublico = {
  kind: "PRODUTO" | "COMBO";
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  salePrice: unknown;
  imageUrl: string | null;
  gallery: unknown;
  portionLabel: string | null;
  category: unknown;
  availableDays: string | null;
  requiresKitchen: boolean;
  /** So para COMBO: o que vem dentro. Apenas nome e quantidade — nunca custo. */
  contents: { name: string; quantity: number }[] | null;
};

async function resolverPublico(ref: string): Promise<ItemPublico | null> {
  const p = await prisma.product.findFirst({
    where: { ...PUBLICAMENTE_A_VENDA, OR: [{ slug: ref }, { id: ref }] },
    select: CAMPOS_SEGUROS_DO_PRODUTO,
  });
  if (p) return { kind: "PRODUTO", ...p, contents: null };

  const c = await prisma.combo.findFirst({
    where: { ...COMBO_PUBLICAMENTE_A_VENDA, OR: [{ slug: ref }, { id: ref }] },
    select: {
      ...CAMPOS_SEGUROS_DO_COMBO,
      gallery: true,
      requiresKitchen: true,
      // ComboItem tem unitCostSnapshot e totalCost. Selecionamos APENAS nome e
      // quantidade: custo nao pode chegar perto do cliente.
      items: { select: { quantity: true, product: { select: { name: true } } } },
    },
  });
  if (!c) return null;

  return {
    kind: "COMBO",
    id: c.id,
    slug: c.slug,
    name: c.name,
    description: c.description,
    salePrice: c.salePrice,
    imageUrl: c.imageUrl,
    gallery: c.gallery,
    portionLabel: null,
    category: c.category,
    availableDays: null,
    requiresKitchen: c.requiresKitchen,
    contents: c.items.map((i) => ({ name: i.product.name, quantity: Number(i.quantity) })),
  };
}

const produto: QualquerAgentTool = {
  name: "cx_get_product",
  description:
    "Detalhe de UM produto do cardápio público, por publicRef (slug ou id). " +
    "ESTABELECE: nome, preço, porção e descrição oficiais. " +
    "NOT_AVAILABLE significa que a Casa Roxa não vende esse item — trate igual a " +
    "'não existe', sem especular sobre o motivo.",
  input: z.object({ publicRef: z.string().min(1).max(120) }),
  output: okDe(
    produtoPublico
      .extend({
        // Só COMBO traz conteúdo. Responde "o que vem no Combo Frango?" sem precisar de
        // uma tool separada — e sem nenhum campo de custo do ComboItem.
        contents: z.array(z.object({ name: z.string(), quantity: z.number() })).nullable(),
      })
      .nullable(),
  ),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise · PUBLICAMENTE_A_VENDA",
  executar: async (entrada: { publicRef: string }) => {
    const p = await resolverPublico(entrada.publicRef);
    return {
      status: p ? "OK" : "NOT_AVAILABLE",
      dados: p ? { ...paraPublico(p, p.kind), contents: p.contents } : null,
      evidencia: agora(),
    };
  },
};

// ---------------------------------------------------------------- cx_get_product_media

const midia: QualquerAgentTool = {
  name: "cx_get_product_media",
  description:
    "Fotos REAIS cadastradas de um produto público. " +
    "ESTABELECE: quais imagens existem. NÃO gere imagem, não use foto de item parecido " +
    "e não descreva foto que não veio aqui. Sem foto cadastrada, diga que não tem foto.",
  input: z.object({ publicRef: z.string().min(1).max(120) }),
  output: okDe(
    z.object({ primary: z.string().nullable(), gallery: z.array(z.string()) }).nullable(),
  ),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise · PUBLICAMENTE_A_VENDA",
  executar: async (entrada: { publicRef: string }) => {
    // O produto precisa resolver como PÚBLICO antes de qualquer mídia ser lida —
    // senão o id de um item oculto viraria caminho para a foto dele.
    const p = await resolverPublico(entrada.publicRef);
    if (!p) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };

    const galeria = Array.isArray(p.gallery)
      ? (p.gallery as unknown[]).filter((g): g is string => typeof g === "string")
      : [];
    const temAlguma = Boolean(p.imageUrl) || galeria.length > 0;
    return {
      status: temAlguma ? "OK" : "NOT_AVAILABLE",
      dados: { primary: p.imageUrl ?? null, gallery: galeria },
      evidencia: agora(),
    };
  },
};

// ---------------------------------------------------------------- cx_get_product_link

const link: QualquerAgentTool = {
  name: "cx_get_product_link",
  description:
    "Link oficial de um produto público. Use SEMPRE esta tool para mandar link — nunca " +
    "monte endereço por conta própria a partir do nome. Produto não público não tem link.",
  input: z.object({ publicRef: z.string().min(1).max(120) }),
  output: okDe(z.object({ url: z.string() }).nullable()),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise · linkCanonico",
  executar: async (entrada: { publicRef: string }) => {
    const p = await resolverPublico(entrada.publicRef);
    // Uma URL histórica de item despublicado pode até responder por compatibilidade,
    // mas comercialmente oculto continua oculto para o agente.
    if (!p) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };

    // D2-01: ou sai URL ABSOLUTA canonica, ou nao sai nada. Entregar caminho relativo
    // fazia o modelo completar o dominio — e no eval ao vivo ele completou com um
    // dominio inexistente. Tool que entrega meio fato convida a inventar o resto.
    const url = urlPublica(`/cardapio/${p.kind === "COMBO" ? "combo" : "produto"}/${p.slug ?? p.id}`);
    if (!url) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };
    return { status: "OK", dados: { url }, evidencia: agora() };
  },
};

// ---------------------------------------------------------------- cx_get_store_hours

const horarios: QualquerAgentTool = {
  name: "cx_get_store_hours",
  description:
    "Horários oficiais. Devolve SEPARADAMENTE o funcionamento da loja e o da cozinha, " +
    "porque são coisas diferentes: a loja pode estar aberta sem a cozinha estar " +
    "produzindo. Nunca responda horário de memória — sempre use esta tool.",
  input: z.object({}),
  output: okDe(
    z.object({
      store: z.string().nullable(),
      kitchen: z.string().nullable(),
      kitchenScheduleEnabled: z.boolean(),
      orderLeadTimeHours: z.number().int(),
      menuClosed: z.boolean(),
      menuClosedMessage: z.string().nullable(),
    }),
  ),
  readOnly: true,
  risco: "LOW",
  autoridade: "Settings (configuração autoritativa)",
  executar: async () => {
    const s = await prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        openingHours: true,
        kitchenHours: true,
        kitchenScheduleEnabled: true,
        orderLeadTimeHours: true,
        cardapioClosed: true,
        cardapioClosedMessage: true,
      },
    });
    if (!s) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };
    return {
      status: "OK",
      dados: {
        store: s.openingHours ?? null,
        kitchen: s.kitchenHours ? JSON.stringify(s.kitchenHours) : null,
        kitchenScheduleEnabled: s.kitchenScheduleEnabled,
        orderLeadTimeHours: s.orderLeadTimeHours,
        menuClosed: s.cardapioClosed,
        menuClosedMessage: s.cardapioClosedMessage ?? null,
      },
      evidencia: agora(),
    };
  },
};

// ---------------------------------------------------- cx_get_fulfillment_availability

const disponibilidade: QualquerAgentTool = {
  name: "cx_get_fulfillment_availability",
  description:
    "O que se SABE sobre CONSEGUIR o item — em partes separadas, nunca num sim/não. " +
    "ESTABELECE: se está listado à venda, em que dias sai, e se depende da cozinha. " +
    "NÃO ESTABELECE ESTOQUE: o sistema não tem contagem por produto, e esta tool sempre " +
    "devolve inventoryConfirmed=null. Nunca diga 'temos em estoque' ou 'tem disponível " +
    "agora' com base nela — diga no máximo que o item está no cardápio.",
  input: z.object({ publicRef: z.string().min(1).max(120) }),
  output: okDe(
    z.object({
      listedForSale: z.boolean(),
      dateEligibility: z.string(),
      requiresKitchen: z.boolean(),
      inventoryConfirmed: z.null(),
    }).nullable(),
  ),
  readOnly: true,
  risco: "LOW",
  autoridade: "public-merchandise + Product.availableDays + requiresKitchen",
  executar: async (entrada: { publicRef: string }) => {
    const p = await resolverPublico(entrada.publicRef);
    if (!p) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };
    return {
      status: "OK",
      dados: {
        listedForSale: true,
        dateEligibility: p.availableDays
          ? `só nestes dias: ${nomeDosDias(p.availableDays)}`
          : "todos os dias de funcionamento",
        requiresKitchen: p.requiresKitchen,
        // Deliberadamente null: não existe autoridade de estoque por PRODUTO. O saldo
        // vive por INGREDIENTE, e a ligação 1:1 só vale para revenda. Inferir daí seria
        // afirmar como fato uma dedução — ver CAPABILITY_GAP no TOOL-CATALOG.md.
        inventoryConfirmed: null,
      },
      evidencia: agora(),
    };
  },
};

export const CX_READ_TOOLS: QualquerAgentTool[] = [
  menu,
  busca,
  produto,
  midia,
  link,
  horarios,
  disponibilidade,
];
