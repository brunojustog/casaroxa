import type { Metadata } from "next";
import { MonteSuaMarmitaClient } from "@/components/public/encomenda/MonteSuaMarmitaClient";
import type { IconKey } from "@/components/public/encomenda/monte-ui";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/server/services/public-menu.service";
import {
  generateKitchenDays,
  kitchenConfigFromSettings,
  type DayKey,
} from "@/lib/kitchen-schedule";
import { NOME_DIA, ORDEM_DIAS, diaLabel } from "@/domain/kitchen-copy";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Monte a sua Marmita",
  description:
    "Monte a sua marmita da Casa Roxa: escolha a mistura e os acompanhamentos, e agende a retirada ou entrega em Jaú.",
};

/*
 * Monte a sua Marmita — mesmo motor/visual do Monte seu Combo. Marmita tem PREÇO FECHADO
 * (tirar acompanhamento não muda o preço — decisão do Bruno 2026-09-14); o "sem X" vai na
 * observação da encomenda, que sai na comanda da cozinha. Nomes = produtos reais.
 */

const [PRODUTO_COSTELA, PRODUTO_FRANGO] = MARMITA_PRODUTOS;
const MISTURAS: Array<{ produto: string; tipo: "costela" | "frango"; label: string; meta: string }> = [
  { produto: PRODUTO_COSTELA, tipo: "costela", label: "Costela", meta: "200 g de costela assada" },
  { produto: PRODUTO_FRANGO, tipo: "frango", label: "Frango", meta: "¼ de frango assado" },
];
const MAIS_PEDIDO = PRODUTO_COSTELA;

export type LadoKey = "arroz" | "maionese" | "mandioca" | "farofa";

/** Ordem dos passos (Bruno): arroz → maionese → mandioca → farofa. Fotos recortadas do carrossel. */
const LADOS: Array<{ key: LadoKey; nome: string; fotoUrl: string; icone: IconKey }> = [
  { key: "arroz", nome: "Arroz", fotoUrl: "/encomenda/marmita/arroz.webp", icone: "arroz" },
  { key: "maionese", nome: "Maionese", fotoUrl: "/encomenda/marmita/maionese.webp", icone: "maionese" },
  { key: "mandioca", nome: "Mandioca com bacon", fotoUrl: "/encomenda/marmita/mandioca.webp", icone: "mandioca" },
  { key: "farofa", nome: "Farofa", fotoUrl: "/encomenda/marmita/farofa.webp", icone: "farofa" },
];
const FOTO_POTE_VAZIO = "/encomenda/marmita/pote-vazio.webp";

const BEBIDAS: Array<{ key: string; produto: string; icone: IconKey }> = [
  { key: "cocalata", produto: "Coca-Cola Lata 310ml", icone: "lata" },
  { key: "cocazerolata", produto: "Coca-Cola Zero Lata 310ml", icone: "lata" },
  { key: "tubaina", produto: "Itubaína Lata 350ml", icone: "lata" },
  { key: "agua", produto: "Água Mineral 500ml", icone: "garrafa" },
  { key: "coca2l", produto: "Coca-Cola 2L", icone: "garrafa" },
  { key: "cocazero2l", produto: "Coca-Cola Zero 2L", icone: "garrafa" },
];

// NOME_DIA / ORDEM_DIAS / diaLabel: src/domain/kitchen-copy.ts

export type MarmitaMistura = {
  id: string;
  name: string;
  tipo: "costela" | "frango";
  label: string;
  meta: string;
  priceCents: number;
  imageUrl: string | null;
  popular: boolean;
  available: boolean;
};
export type MarmitaLado = { key: LadoKey; nome: string; fotoUrl: string; icone: IconKey };
export type MarmitaBebida = {
  key: string;
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string | null;
  icone: IconKey;
};
export type MarmitaData = {
  misturas: MarmitaMistura[];
  lados: MarmitaLado[];
  fotoPoteVazio: string;
  bebidas: MarmitaBebida[];
  kitchen: {
    days: Array<{ id: string; label: string; meta: string | null; slots: Array<{ value: string; label: string }> }>;
    /** "sábado das 07:00 às 14:00" */
    hoursText: string | null;
    /** Como chamar o dia na tela: "sábado" quando só sai num dia da semana,
     *  "dia" quando sai em mais de um. Derivado de Product.availableDays +
     *  Settings.kitchenHours — nunca hard-coded (P9 — UX-RC1). */
    diaLabel: string;
  };
  deliveryFeeCents: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
};

export default async function MonteSuaMarmitaPage() {
  const nomes = [...MISTURAS.map((m) => m.produto), ...BEBIDAS.map((b) => b.produto)];
  const [rows, settings, kitchenSettings] = await Promise.all([
    prisma.product.findMany({
      where: { name: { in: nomes } },
      select: { id: true, name: true, salePrice: true, active: true, imageUrl: true, availableDays: true },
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
  const byName = new Map(rows.map((r) => [r.name, r]));
  const cents = (v: unknown) => (v == null ? 0 : Math.round(Number(v) * 100));

  const misturas: MarmitaMistura[] = MISTURAS.flatMap((m) => {
    const p = byName.get(m.produto);
    if (!p) return [];
    return [{
      id: p.id,
      name: p.name,
      tipo: m.tipo,
      label: m.label,
      meta: m.meta,
      priceCents: cents(p.salePrice),
      imageUrl: p.imageUrl || null,
      popular: m.produto === MAIS_PEDIDO,
      available: p.active && cents(p.salePrice) > 0,
    }];
  });

  const bebidas: MarmitaBebida[] = BEBIDAS.flatMap((b) => {
    const p = byName.get(b.produto);
    if (!p || !p.active || cents(p.salePrice) <= 0) return [];
    return [{ key: b.key, id: p.id, name: p.name, priceCents: cents(p.salePrice), imageUrl: p.imageUrl || null, icone: b.icone }];
  });

  // Dias em que TODAS as marmitas do funil podem sair (availableDays; null = todo dia).
  const permitidos = new Set<DayKey>(ORDEM_DIAS);
  for (const m of MISTURAS) {
    const dias = byName.get(m.produto)?.availableDays;
    if (!dias) continue;
    const set = new Set(dias.split(",").map((d) => d.trim().toUpperCase()));
    for (const d of [...permitidos]) if (!set.has(d)) permitidos.delete(d);
  }

  const config = kitchenConfigFromSettings(kitchenSettings ?? {});
  const days = generateKitchenDays(config)
    .filter((d) => permitidos.has(d.dayKey))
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
  const diasComCozinha = ORDEM_DIAS.filter((k) => permitidos.has(k) && config.hours[k]);
  const hoursText =
    ORDEM_DIAS.filter((k) => permitidos.has(k) && config.hours[k])
      .map((k) => `${NOME_DIA[k]} das ${config.hours[k]!.open} às ${config.hours[k]!.close}`)
      .join(" e ") || null;

  const data: MarmitaData = {
    misturas,
    lados: LADOS,
    fotoPoteVazio: FOTO_POTE_VAZIO,
    bebidas,
    kitchen: { days, hoursText, diaLabel: diaLabel(diasComCozinha) },
    deliveryFeeCents: Math.round((settings.deliveryFee ?? 0) * 100),
    pickupEnabled: settings.pickupEnabled,
    deliveryEnabled: settings.deliveryEnabled,
  };

  return <MonteSuaMarmitaClient data={data} />;
}
