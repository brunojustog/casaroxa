import type { Metadata } from "next";
import { UtensilsCrossed, Clock } from "lucide-react";
import { MonteSeuComboClient } from "@/components/public/encomenda/MonteSeuComboClient";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/server/services/public-menu.service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Monte seu Combo",
  description:
    "Monte seu combo de assado da Casa Roxa: escolha a carne e os acompanhamentos, e agende a retirada ou entrega em Jaú.",
};

/** Produtos que compõem o funil (nomes reais do catálogo, preços do sistema). */
const CARNES = [
  "Costela 500g",
  "Costela 1kg",
  "Costela 1,5kg",
  "Frango Assado Inteiro",
];
const ARROZ = "Arroz Branco";
const MANDIOCA = "Mandioca Cozida com Bacon e Alho 500g";
const FAROFAS = ["Farofa da Casa 180g", "Farofa da Casa 280g"];
const MAIONESES = ["Maionese 350g", "Maionese 500g"];
const PUDIM = "Pudim de Leite Condensado";

const ALL_NAMES = [
  ...CARNES,
  ARROZ,
  MANDIOCA,
  ...FAROFAS,
  ...MAIONESES,
  PUDIM,
];

export type ComboOption = { id: string; name: string; priceCents: number };

function opt(
  byName: Map<string, { id: string; name: string; salePrice: unknown }>,
  name: string,
): ComboOption {
  const p = byName.get(name);
  if (!p || p.salePrice == null) {
    // Fail-loud: o funil depende destes produtos cadastrados e com preço.
    throw new Error(
      `Monte seu Combo: produto "${name}" não encontrado ou sem preço no catálogo.`,
    );
  }
  return { id: p.id, name: p.name, priceCents: Math.round(Number(p.salePrice) * 100) };
}

export default async function MonteSeuComboPage() {
  const [rows, settings] = await Promise.all([
    prisma.product.findMany({
      where: { active: true, name: { in: ALL_NAMES } },
      select: { id: true, name: true, salePrice: true },
    }),
    getSiteSettings(),
  ]);
  const byName = new Map(rows.map((r) => [r.name, r]));

  const options = {
    carnes: CARNES.map((n) => opt(byName, n)),
    arroz: opt(byName, ARROZ),
    mandioca: opt(byName, MANDIOCA),
    farofas: FAROFAS.map((n) => opt(byName, n)),
    maioneses: MAIONESES.map((n) => opt(byName, n)),
    pudim: opt(byName, PUDIM),
  };

  const settingsRow = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { orderLeadTimeHours: true },
  });
  const leadHours = settingsRow?.orderLeadTimeHours ?? 48;

  return (
    <div className="space-y-6">
      <header className="space-y-3 rounded-xl border-2 border-roxa-200 bg-roxa-50/60 p-5">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
          <UtensilsCrossed className="h-3 w-3" />
          Monte seu Combo
        </div>
        <h1 className="font-serif text-2xl font-bold text-roxa-900">
          Monte seu combo
        </h1>
        <p className="text-sm text-slate-700">
          Escolha a carne e os acompanhamentos. Você agenda a data e a gente
          confirma pelo WhatsApp.
        </p>
        <p className="inline-flex items-center gap-1 text-xs text-roxa-800">
          <Clock className="h-3 w-3" />
          Pedido com pelo menos <strong>{leadHours}h</strong> de antecedência.
        </p>
      </header>

      <MonteSeuComboClient
        options={options}
        leadHours={leadHours}
        deliveryEnabled={settings.deliveryEnabled}
        pickupEnabled={settings.pickupEnabled}
        deliveryFee={settings.deliveryFee}
      />
    </div>
  );
}
