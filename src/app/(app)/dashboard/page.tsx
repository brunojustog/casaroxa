import Link from "next/link";
import {
  Carrot,
  ClipboardList,
  DollarSign,
  Warehouse,
  ShoppingCart,
  Activity,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { CardapioToggle } from "@/components/dashboard/CardapioToggle";
import { prisma } from "@/lib/prisma";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertsList } from "@/components/dashboard/AlertsList";
import { BirthdayCard } from "@/components/dashboard/BirthdayCard";
import { CmvByCategoryChart } from "@/components/dashboard/charts/CmvByCategoryChart";
import { CategoryDistributionChart } from "@/components/dashboard/charts/CategoryDistributionChart";
import { TopItemsChart } from "@/components/dashboard/charts/TopItemsChart";
import {
  getDashboardData,
  getOperatorDashboardData,
} from "@/server/services/dashboard.service";
import { formatBRL, formatPercent } from "@/lib/format";
import { PeriodoFiltro } from "@/components/dashboard/PeriodoFiltro";
import { VisaoGeralPeriodo } from "@/components/dashboard/VisaoGeralPeriodo";
import { getOverviewPeriodo } from "@/server/services/overview.service";
import { lerPeriodoKey, resolverPeriodo } from "@/domain/dashboard-period";
import { auth } from "@/server/auth";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (session?.user?.role === "OPERADOR") {
    return <OperatorDashboard />;
  }

  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const agora = new Date();
  const periodo = resolverPeriodo(lerPeriodoKey(um(sp.periodo)), agora, {
    de: um(sp.de),
    ate: um(sp.ate),
  });

  const [d, storeStatus, overview] = await Promise.all([
    getDashboardData(),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { cardapioClosed: true, cardapioClosedMessage: true },
    }),
    getOverviewPeriodo(periodo, agora),
  ]);

  const targetProductCmv = d.settings ? Number(d.settings.defaultCmvChicken) : 0.5;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`${d.settings?.businessName ?? "Casa Roxa"} — visão geral em tempo real.`}
      />

      <CardapioToggle
        closed={storeStatus?.cardapioClosed ?? false}
        message={storeStatus?.cardapioClosedMessage ?? null}
      />

      {/* KPIs principais */}
      <PeriodoFiltro atual={periodo.key} />

      <VisaoGeralPeriodo
        dados={overview}
        periodo={periodo}
        alvoMensal={d.monthlyRevenueTarget}
        ticketAlvo={Number(d.settings?.targetAverageTicket ?? 0)}
        cmvMeta={targetProductCmv}
        agora={agora}
      />

      {/* Ações rápidas — logo após KPIs pra acesso direto à operação */}
      <section>
        <h2 className="text-sm font-semibold text-slate-700 mb-3">Ações rápidas</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <ShortcutLink href="/vendas/nova" icon={DollarSign} label="Nova venda" tone="primary" />
          <ShortcutLink href="/estoque/lancar" icon={Warehouse} label="Lançar movimento" />
          <ShortcutLink href="/compras/nova" icon={ShoppingCart} label="Nova compra" />
          <ShortcutLink href="/ingredientes/novo" icon={Carrot} label="Novo ingrediente" />
          <ShortcutLink href="/fichas-tecnicas" icon={ClipboardList} label="Editar ficha" />
          <ShortcutLink href="/resultado" icon={Activity} label="Ver resultado" />
        </div>
      </section>

      {/* Alertas + distribuição lado a lado */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <AlertsList alerts={d.alerts} />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Produtos por categoria</CardTitle>
          </CardHeader>
          <CardContent>
            <CategoryDistributionChart data={d.charts.categoryDistribution} />
          </CardContent>
        </Card>
      </section>

      {/* Aniversariantes do mês — atalho pra gerar cupom personalizado */}
      <section>
        <BirthdayCard customers={d.birthdayCustomers} />
      </section>

      {/* CMV por categoria */}
      <section>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">CMV médio por categoria</CardTitle>
          </CardHeader>
          <CardContent>
            <CmvByCategoryChart
              data={d.charts.cmvByCategory}
              defaultTarget={targetProductCmv}
            />
          </CardContent>
        </Card>
      </section>

      {/* Top lucros e top CMVs */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top 5 — produtos mais lucrativos</CardTitle>
          </CardHeader>
          <CardContent>
            <TopItemsChart data={d.charts.topProductsByProfit} format="money" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top 5 — produtos com maior CMV</CardTitle>
          </CardHeader>
          <CardContent>
            <TopItemsChart data={d.charts.topProductsByCmv} format="percent" color="warn" />
          </CardContent>
        </Card>
      </section>

      {/* Top combos por lucro */}
      <section>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top 5 — combos mais lucrativos</CardTitle>
          </CardHeader>
          <CardContent>
            <TopItemsChart data={d.charts.topCombosByProfit} format="money" />
          </CardContent>
        </Card>
      </section>

    </div>
  );
}

async function OperatorDashboard() {
  const [d, storeStatus] = await Promise.all([
    getOperatorDashboardData(),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { cardapioClosed: true, cardapioClosedMessage: true },
    }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`${d.settings?.businessName ?? "Casa Roxa"} — operação do dia.`}
      />

      <CardapioToggle
        closed={storeStatus?.cardapioClosed ?? false}
        message={storeStatus?.cardapioClosedMessage ?? null}
      />

      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Vendas em aberto"
          value={String(d.counts.openSales)}
          tone={d.counts.openSales > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Vendas concluídas hoje"
          value={String(d.counts.salesToday)}
          tone="success"
        />
        <KpiCard
          label="Vendas (30 dias)"
          value={String(d.counts.salesLast30Days)}
          hint="concluídas"
        />
        <KpiCard
          label="Movimentos hoje"
          value={String(d.counts.movementsToday)}
          hint="estoque"
        />
        <KpiCard
          label="Movimentos (30 dias)"
          value={String(d.counts.movementsLast30Days)}
          hint="estoque"
        />
      </section>

      <section>
        <h2 className="text-sm font-semibold text-slate-700 mb-3">Ações rápidas</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          <ShortcutLink href="/vendas/nova" icon={DollarSign} label="Nova venda" tone="primary" />
          <ShortcutLink href="/vendas" icon={DollarSign} label="Vendas em aberto" />
          <ShortcutLink href="/estoque/lancar" icon={Warehouse} label="Lançar movimento" />
          <ShortcutLink href="/estoque" icon={Warehouse} label="Ver estoque" />
        </div>
      </section>

      {d.alerts.length > 0 && (
        <section>
          <AlertsList alerts={d.alerts} />
        </section>
      )}
    </div>
  );
}

function ShortcutLink({
  href,
  icon: Icon,
  label,
  tone = "default",
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone?: "default" | "primary";
}) {
  const isPrimary = tone === "primary";
  return (
    <Link
      href={href}
      className={
        isPrimary
          ? "group flex flex-col items-start gap-2 rounded-lg border border-roxa-300 bg-roxa-50 p-4 hover:bg-roxa-100 hover:shadow-sm transition"
          : "group flex flex-col items-start gap-2 rounded-lg border border-slate-200 bg-white p-4 hover:border-roxa-300 hover:shadow-sm transition"
      }
    >
      <div
        className={
          isPrimary
            ? "grid h-9 w-9 place-items-center rounded-md bg-roxa-700 text-white"
            : "grid h-9 w-9 place-items-center rounded-md bg-roxa-50 text-roxa-700 group-hover:bg-roxa-100"
        }
      >
        <Icon className="h-4 w-4" />
      </div>
      <span
        className={isPrimary ? "text-sm font-semibold text-roxa-800" : "text-sm font-medium text-slate-800"}
      >
        {label}
      </span>
    </Link>
  );
}
