import { History, MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SettingsForm } from "@/components/settings/SettingsForm";
import {
  getSettings,
  getSettingsHistory,
} from "@/server/services/settings.service";
import { parseKitchenHours } from "@/lib/kitchen-schedule";
import { formatDateTime } from "@/lib/format";
import { lerRelatorioDeCliques } from "@/server/services/grupo-clicks.service";

export const dynamic = "force-dynamic";

export default async function ConfiguracoesPage() {
  const [settings, history, cliques] = await Promise.all([
    getSettings(),
    getSettingsHistory(20),
    lerRelatorioDeCliques(),
  ]);

  const kh = parseKitchenHours(settings.kitchenHours);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Configurações / Premissas"
        description="Parâmetros globais usados pelo simulador, cenários e dashboard. Cada alteração fica registrada no histórico."
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3">
          <SettingsForm
            initial={{
              businessName: settings.businessName,
              fixedMonthlyCost: Number(settings.fixedMonthlyCost),
              investedAmount: Number(settings.investedAmount),
              plannedInvestment: Number(settings.plannedInvestment),
              targetAverageTicket: Number(settings.targetAverageTicket),
              targetOrdersPerWeekend: settings.targetOrdersPerWeekend,
              weekendsPerMonth: settings.weekendsPerMonth,
              defaultCmvChicken: Number(settings.defaultCmvChicken),
              defaultCmvBeefRib: Number(settings.defaultCmvBeefRib),
              defaultCmvPork: Number(settings.defaultCmvPork),
              defaultCmvSides: Number(settings.defaultCmvSides),
              defaultCmvExtras: Number(settings.defaultCmvExtras),
              defaultCmvBeverages: Number(settings.defaultCmvBeverages),
              defaultCmvCombos: Number(settings.defaultCmvCombos),
              cardFeePercent: Number(settings.cardFeePercent),
              appFeePercent: Number(settings.appFeePercent),
              beefRibLossPercent: Number(settings.beefRibLossPercent),
              porkRibLossPercent: Number(settings.porkRibLossPercent),
              pancetaLossPercent: Number(settings.pancetaLossPercent),
              porkLoinLossPercent: Number(settings.porkLoinLossPercent),
              siteSlogan: settings.siteSlogan,
              whatsappNumber: settings.whatsappNumber,
              phoneNumber: settings.phoneNumber,
              address: settings.address,
              addressNeighborhood: settings.addressNeighborhood,
              openingHours: settings.openingHours,
              instagramUrl: settings.instagramUrl,
              facebookUrl: settings.facebookUrl,
              emporioWhatsappGroupUrl: settings.emporioWhatsappGroupUrl,
              promoWhatsappGroupUrl: settings.promoWhatsappGroupUrl,
              promoGroupOgImageUrl: settings.promoGroupOgImageUrl,
              pickupEnabled: settings.pickupEnabled,
              deliveryEnabled: settings.deliveryEnabled,
              deliveryFeeNote: settings.deliveryFeeNote,
              minimumOrderValue: settings.minimumOrderValue
                ? Number(settings.minimumOrderValue)
                : null,
              heroPromoTitle: settings.heroPromoTitle,
              heroPromoText: settings.heroPromoText,
              heroPromoImageUrl: settings.heroPromoImageUrl,
              heroPromoLinkLabel: settings.heroPromoLinkLabel,
              heroPromoLinkHref: settings.heroPromoLinkHref,
              whatsappApiEnabled: settings.whatsappApiEnabled,
              whatsappNotifyConfirmed: settings.whatsappNotifyConfirmed,
              whatsappNotifyReady: settings.whatsappNotifyReady,
              whatsappNotifyOnDelivery: settings.whatsappNotifyOnDelivery,
              whatsappNotifyBirthday: settings.whatsappNotifyBirthday,
              whatsappNotifyLoyaltyRedeem: settings.whatsappNotifyLoyaltyRedeem,
              whatsappNotifyPaymentReceived: settings.whatsappNotifyPaymentReceived,
              whatsappNotifyOrderRequestReceived: settings.whatsappNotifyOrderRequestReceived,
              whatsappNotifyOrderRequestApproved: settings.whatsappNotifyOrderRequestApproved,
              whatsappNotifyOrderRequestRejected: settings.whatsappNotifyOrderRequestRejected,
              whatsappNotifyOrderRequestReady: settings.whatsappNotifyOrderRequestReady,
              whatsappNotifyNpsRequest: settings.whatsappNotifyNpsRequest,
              whatsappNotifyAbandonedCart: settings.whatsappNotifyAbandonedCart,
              abandonedCartNotifyAfterMinutes: settings.abandonedCartNotifyAfterMinutes,
              asaasEnabled: settings.asaasEnabled,
              asaasPaymentTtlHours: settings.asaasPaymentTtlHours,
              kitchenScheduleEnabled: settings.kitchenScheduleEnabled,
              kitchenSatOpen: kh.SAB?.open ?? "",
              kitchenSatClose: kh.SAB?.close ?? "",
              kitchenSunOpen: kh.DOM?.open ?? "",
              kitchenSunClose: kh.DOM?.close ?? "",
            }}
          />
        </div>

        <aside className="space-y-6">
          {/* Cliques no grupo — serve para dividir o gasto do anúncio pelo número de
              entradas. A contagem vem do SERVIDOR (tabela GroupLinkClick), não do Pixel nem
              do Umami: bloqueador de anúncio derruba os dois, e pagar por um clique que o
              próprio relatório não enxerga seria o pior dos mundos. */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                Entradas no grupo
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-xl font-bold tabular-nums text-slate-900">{cliques.total7}</p>
                  <p className="text-[11px] text-slate-500">últimos 7 dias</p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-xl font-bold tabular-nums text-slate-900">{cliques.total30}</p>
                  <p className="text-[11px] text-slate-500">últimos 30 dias</p>
                </div>
              </div>

              {cliques.total30 === 0 ? (
                <p className="text-xs text-slate-500">
                  Nenhum clique ainda. Assim que a campanha rodar, a contagem aparece aqui.
                </p>
              ) : (
                <>
                  <div>
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Por origem (30 dias)
                    </p>
                    <ul className="space-y-1">
                      {cliques.porOrigem30.map((l) => (
                        <li key={l.chave} className="flex justify-between gap-2 text-xs">
                          <span className="truncate text-slate-700">{l.chave}</span>
                          <span className="font-semibold tabular-nums text-slate-900">{l.total}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Por utm_source (30 dias)
                    </p>
                    <ul className="space-y-1">
                      {cliques.porUtmSource30.map((l) => (
                        <li key={l.chave} className="flex justify-between gap-2 text-xs">
                          <span className="truncate text-slate-700">{l.chave}</span>
                          <span className="font-semibold tabular-nums text-slate-900">{l.total}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <History className="h-4 w-4 text-slate-500" />
                Histórico de alterações
              </CardTitle>
            </CardHeader>
            <CardContent>
              {history.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Sem alterações registradas ainda.
                </p>
              ) : (
                <ul className="space-y-2">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="rounded-md border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-slate-500">
                          {formatDateTime(h.changedAt)}
                        </span>
                        {h.changedBy?.name && (
                          <span className="text-slate-400">{h.changedBy.name}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
