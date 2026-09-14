import type { Metadata } from "next";
import { MonteSeuComboClient } from "@/components/public/encomenda/MonteSeuComboClient";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/server/services/public-menu.service";
import {
  generateKitchenDays,
  kitchenConfigFromSettings,
  type DayKey,
} from "@/lib/kitchen-schedule";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Monte seu Combo",
  description:
    "Monte seu combo de assado da Casa Roxa: escolha a carne e cada acompanhamento, e agende a retirada ou entrega em Jaú.",
};

/*
 * Funil fiel ao protótipo `prototipos/monte-seu-combo` (combo.js). Os nomes abaixo
 * são os produtos REAIS do catálogo — preço, foto e disponibilidade vêm do banco.
 * Pra trocar um item do funil, troque o nome aqui.
 */

const COSTELAS = ["Costela 500g", "Costela 1kg", "Costela 1,5kg"];
const FRANGOS = ["Frango Assado Inteiro"];
const MAIS_PEDIDO = "Costela 1kg";

const LADOS = {
  arroz: ["Arroz Branco"],
  mandioca: ["Mandioca Cozida com Bacon e Alho 500g"],
  farofa: ["Farofa da Casa 180g", "Farofa da Casa 280g"],
  maionese: ["Maionese 350g", "Maionese 500g"],
} as const;

/** "Sugerido para …" — por carne, qual opção vem marcada (combo.js SUGESTAO). */
const SUGESTAO: Record<string, Record<keyof typeof LADOS, string>> = {
  "Costela 500g": { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" },
  "Costela 1kg": { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" },
  "Costela 1,5kg": { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 280g", maionese: "Maionese 350g" },
  "Frango Assado Inteiro": { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 280g", maionese: "Maionese 350g" },
};

const CARNE_LABEL: Record<string, string> = {
  "Costela 500g": "500 g de costela",
  "Costela 1kg": "1 kg de costela",
  "Costela 1,5kg": "1,5 kg de costela",
  "Frango Assado Inteiro": "frango inteiro",
};

/** Quantas pessoas serve (texto do protótipo). */
const SERVE: Record<string, string> = {
  "Costela 500g": "serve 1 a 2 pessoas",
  "Costela 1kg": "serve 3 a 4 pessoas",
  "Costela 1,5kg": "serve 5 a 6 pessoas",
  "Frango Assado Inteiro": "~2,2 kg · serve 3 a 4 pessoas",
  "Mandioca Cozida com Bacon e Alho 500g": "serve 2 a 3",
  "Farofa da Casa 180g": "serve 2 a 3",
  "Maionese 350g": "serve 2 a 3",
  "Maionese 500g": "serve 4 a 6",
};

/** Última tela ("Quer adicionar algo mais?") — extras com quantidade. */
const ADDONS: Array<{
  grupo: string;
  itens: Array<{ key: string; produto: string; nome?: string; icone: IconKey }>;
}> = [
  {
    grupo: "Capriche no combo",
    itens: [
      { key: "x-arroz", produto: "Arroz Branco", nome: "Porção extra de arroz", icone: "arroz" },
      { key: "x-mandioca", produto: "Mandioca Cozida com Bacon e Alho 500g", nome: "Porção extra de mandioca", icone: "mandioca" },
      { key: "x-farofa", produto: "Farofa da Casa 180g", nome: "Farofa extra (180 g)", icone: "farofa" },
      { key: "x-maionese", produto: "Maionese 350g", nome: "Maionese extra (350 g)", icone: "maionese" },
    ],
  },
  {
    grupo: "Sobremesa",
    itens: [{ key: "pudim", produto: "Pudim de Leite Condensado", icone: "sobremesa" }],
  },
  {
    grupo: "Bebidas",
    itens: [
      { key: "coca2l", produto: "Coca-Cola 2L", icone: "garrafa" },
      { key: "cocazero2l", produto: "Coca-Cola Zero 2L", icone: "garrafa" },
      { key: "cocalata", produto: "Coca-Cola Lata 310ml", icone: "lata" },
      { key: "cocazerolata", produto: "Coca-Cola Zero Lata 310ml", icone: "lata" },
      { key: "tubaina", produto: "Tubaína Lata 350ml", icone: "lata" },
      { key: "agua", produto: "Água Mineral 500ml", icone: "garrafa" },
    ],
  },
];

const FOTO_PORTA = {
  costela: "/menu/uploads/marmitas/marmita-costela-foto.webp",
  frango: "/menu/uploads/marmitas/marmita-frango-foto.webp",
};

const NOME_DIA: Record<DayKey, string> = {
  DOM: "domingo", SEG: "segunda", TER: "terça", QUA: "quarta", QUI: "quinta", SEX: "sexta", SAB: "sábado",
};
const ORDEM_DIAS: DayKey[] = ["SAB", "DOM", "SEG", "TER", "QUA", "QUI", "SEX"];

export type IconKey =
  | "costela" | "frango" | "arroz" | "mandioca" | "farofa" | "maionese" | "garrafa" | "lata" | "sobremesa";
export type SideKey = keyof typeof LADOS;

export type FunnelOption = {
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string | null;
  meta: string | null;
  /** false = inativo/sem preço → card aparece desabilitado ("Indisponível"). */
  available: boolean;
};
export type FunnelCarne = FunnelOption & {
  popular: boolean;
  /** "1 kg de costela" — usado no selo "Sugerido para …". */
  label: string;
  /** Opção sugerida (id) por acompanhamento. */
  sugestao: Partial<Record<SideKey, string>>;
};
export type FunnelAddon = FunnelOption & { key: string; icone: IconKey };
export type FunnelData = {
  carnes: { costela: FunnelCarne[]; frango: FunnelCarne[] };
  lados: Record<SideKey, FunnelOption[]>;
  addons: Array<{ grupo: string; itens: FunnelAddon[] }>;
  portas: { costela: { fotoUrl: string }; frango: { fotoUrl: string } };
  kitchen: {
    days: Array<{ id: string; label: string; meta: string | null; slots: Array<{ value: string; label: string }> }>;
    /** "sábado das 07:00 às 14:00 e domingo das 07:00 às 13:00" */
    hoursText: string | null;
    /** true = agora está fora do horário de produção da cozinha (aviso da tela 01). */
    foraDoHorario: boolean;
  };
  deliveryFeeCents: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
};

type Row = {
  id: string;
  name: string;
  salePrice: unknown;
  active: boolean;
  imageUrl: string | null;
  portionLabel: string | null;
};

function toOption(row: Row | undefined, meta?: string | null): FunnelOption | null {
  if (!row) return null;
  const price = row.salePrice == null ? 0 : Math.round(Number(row.salePrice) * 100);
  return {
    id: row.id,
    name: row.name,
    priceCents: price,
    imageUrl: row.imageUrl || null,
    meta: meta ?? null,
    available: row.active && price > 0,
  };
}

function metaDe(row: Row | undefined): string | null {
  if (!row) return null;
  const partes = [row.portionLabel?.trim(), SERVE[row.name]].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
}

/** Dia/hora "agora" em São Paulo → está dentro de alguma faixa da cozinha? */
function dentroDoHorario(hours: Partial<Record<DayKey, { open: string; close: string }>>, now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hh = (parts.find((p) => p.type === "hour")?.value ?? "00").replace("24", "00");
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  const map: Record<string, DayKey> = { Sun: "DOM", Mon: "SEG", Tue: "TER", Wed: "QUA", Thu: "QUI", Fri: "SEX", Sat: "SAB" };
  const h = hours[map[wd]];
  if (!h) return false;
  const agora = `${hh}:${mm}`;
  return agora >= h.open && agora < h.close;
}

export default async function MonteSeuComboPage() {
  const nomes = [
    ...COSTELAS,
    ...FRANGOS,
    ...Object.values(LADOS).flat(),
    ...ADDONS.flatMap((g) => g.itens.map((i) => i.produto)),
  ];

  const [rows, settings, kitchenSettings] = await Promise.all([
    prisma.product.findMany({
      where: { name: { in: nomes } },
      select: { id: true, name: true, salePrice: true, active: true, imageUrl: true, portionLabel: true },
    }),
    getSiteSettings(),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        kitchenScheduleEnabled: true,
        kitchenHours: true,
        kitchenSlotStepMinutes: true,
        kitchenScheduleWeeksAhead: true,
        kitchenCutoffHours: true,
      },
    }),
  ]);
  const byName = new Map<string, Row>(rows.map((r) => [r.name, r]));

  const lados = Object.fromEntries(
    (Object.keys(LADOS) as SideKey[]).map((k) => [
      k,
      LADOS[k].map((n) => toOption(byName.get(n), metaDe(byName.get(n)))).filter((o): o is FunnelOption => o !== null),
    ]),
  ) as Record<SideKey, FunnelOption[]>;

  const carne = (nome: string): FunnelCarne | null => {
    const base = toOption(byName.get(nome), metaDe(byName.get(nome)));
    if (!base) return null;
    const sug = SUGESTAO[nome] ?? {};
    const sugestao: Partial<Record<SideKey, string>> = {};
    for (const k of Object.keys(LADOS) as SideKey[]) {
      const alvo = lados[k].find((o) => o.name === sug[k] && o.available) ?? lados[k].find((o) => o.available);
      if (alvo) sugestao[k] = alvo.id;
    }
    return { ...base, popular: nome === MAIS_PEDIDO, label: CARNE_LABEL[nome] ?? nome, sugestao };
  };

  const config = kitchenConfigFromSettings(kitchenSettings ?? {});
  const days = generateKitchenDays(config)
    .slice(0, 6)
    .map((d) => {
      const h = config.hours[d.dayKey];
      return {
        id: d.slots[0].value.slice(0, 10) + "-" + d.dayKey,
        label: d.dateLabel,
        meta: h ? `Cozinha ${h.open}–${h.close}` : null,
        slots: d.slots.map((s) => ({ value: s.value, label: s.timeLabel })),
      };
    });
  const hoursText =
    ORDEM_DIAS.filter((k) => config.hours[k])
      .map((k) => `${NOME_DIA[k]} das ${config.hours[k]!.open} às ${config.hours[k]!.close}`)
      .join(" e ") || null;

  const data: FunnelData = {
    carnes: {
      costela: COSTELAS.map(carne).filter((c): c is FunnelCarne => c !== null),
      frango: FRANGOS.map(carne).filter((c): c is FunnelCarne => c !== null),
    },
    lados,
    addons: ADDONS.map((g) => ({
      grupo: g.grupo,
      itens: g.itens
        .map((i) => {
          const o = toOption(byName.get(i.produto));
          return o ? { ...o, name: i.nome ?? o.name, key: i.key, icone: i.icone } : null;
        })
        .filter((a): a is FunnelAddon => a !== null && a.available),
    })).filter((g) => g.itens.length > 0),
    portas: { costela: { fotoUrl: FOTO_PORTA.costela }, frango: { fotoUrl: FOTO_PORTA.frango } },
    kitchen: {
      days,
      hoursText,
      foraDoHorario: !dentroDoHorario(config.hours),
    },
    deliveryFeeCents: Math.round((settings.deliveryFee ?? 0) * 100),
    pickupEnabled: settings.pickupEnabled,
    deliveryEnabled: settings.deliveryEnabled,
  };

  return <MonteSeuComboClient data={data} />;
}
