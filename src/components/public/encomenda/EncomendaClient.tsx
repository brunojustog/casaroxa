"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { trackLead } from "@/lib/analytics-events";
import { formatCep, normalizeCep } from "@/lib/delivery-area";
import { leadTimeNotice } from "@/domain/lead-time";
import { elegivelParaPontoParceiro } from "@/domain/public-order-destination";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  ChevronDown,
  Clock,
  ImageOff,
  Minus,
  Package,
  Plus,
  ShoppingBag,
} from "lucide-react";

type CategoryKey =
  | "COMBOS"
  | "FRANGO"
  | "COSTELA"
  | "SUINOS"
  | "ACOMPANHAMENTOS"
  | "CONGELADOS"
  | "EXTRAS"
  | "BEBIDAS"
  | "EMPORIO" // não aparece aqui (fluxo próprio), mas o tipo cobre o enum
  | "CASA_CHURRASCO"; // E-A: read-compat (schema 57)

type CatalogItem = {
  kind: "PRODUTO" | "COMBO";
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  category: CategoryKey;
};

const CATEGORY_ORDER: CategoryKey[] = [
  "COMBOS",
  "FRANGO",
  "COSTELA",
  "SUINOS",
  "ACOMPANHAMENTOS",
  "CONGELADOS",
  "EXTRAS",
  "BEBIDAS",
];

const CATEGORY_LABEL: Record<CategoryKey, string> = {
  COMBOS: "Combos",
  FRANGO: "Frangos",
  COSTELA: "Costela",
  SUINOS: "Suínos",
  ACOMPANHAMENTOS: "Acompanhamentos",
  CONGELADOS: "Congelados",
  EXTRAS: "Extras",
  BEBIDAS: "Bebidas",
  EMPORIO: "Empório",
  CASA_CHURRASCO: "Casa & Churrasco",
};

const fmt = (cents: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function keyOf(it: CatalogItem) {
  return `${it.kind}:${it.id}`;
}

export type PickupPointOption = {
  id: string;
  slug: string;
  name: string;
  schedule: string | null;
};

export function EncomendaClient({
  catalog,
  leadHours,
  deliveryEnabled,
  pickupEnabled,
  pickupPoints = [],
  ehFluxoDoPonto = false,
  defaultPointSlug = null,
  deliveryFee = 0,
}: {
  catalog: CatalogItem[];
  leadHours: number;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  pickupPoints?: PickupPointOption[];
  /** true quando esta tela JÁ é o fluxo do ponto parceiro (evita atalho para si mesma). */
  ehFluxoDoPonto?: boolean;
  defaultPointSlug?: string | null;
  /// Taxa de entrega automática (0 = não cobra).
  deliveryFee?: number;
}) {
  const router = useRouter();

  // Data padrão: hoje + leadHours arredondado para próxima hora cheia
  const defaultDate = useMemo(() => {
    const d = new Date();
    d.setHours(d.getHours() + leadHours + 1, 0, 0, 0);
    return toLocalInput(d);
  }, [leadHours]);

  const minDate = useMemo(() => {
    const d = new Date();
    d.setHours(d.getHours() + leadHours, 0, 0, 0);
    return toLocalInput(d);
  }, [leadHours]);

  const [qty, setQty] = useState<Record<string, number>>({});
  const [openCats, setOpenCats] = useState<Partial<Record<CategoryKey, boolean>>>({});
  const isCatOpen = (c: CategoryKey) => openCats[c] ?? c === firstCat;
  const toggleCat = (c: CategoryKey) =>
    setOpenCats((cur) => ({ ...cur, [c]: !(cur[c] ?? c === firstCat) }));
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);
  const [requestedFor, setRequestedFor] = useState(defaultDate);
  const defaultPoint =
    pickupPoints.find((p) => p.slug === defaultPointSlug) ?? null;
  // A modalidade PONTO só é OFERECIDA quando este catálogo tem o que vender por lá
  // (RC3-A.1 §3). Desde que os congelados passaram a morar no Empório, o fluxo de
  // assados não tem item elegível — e oferecer uma opção que leva a uma lista vazia é
  // pior do que não oferecer. O suporte genérico continua aqui, intacto, para qualquer
  // superfície cujo catálogo volte a ter itens de ponto.
  const pontoDisponivel =
    pickupPoints.length > 0 && catalog.some(elegivelParaPontoParceiro);
  const initialMode: "PICKUP" | "DELIVERY" | "PONTO" =
    defaultPoint && pontoDisponivel
      ? "PONTO"
      : pickupEnabled
        ? "PICKUP"
        : deliveryEnabled
          ? "DELIVERY"
          : "PICKUP";
  const [deliveryMode, setDeliveryMode] = useState<
    "PICKUP" | "DELIVERY" | "PONTO"
  >(initialMode);
  const [pickupPointId, setPickupPointId] = useState<string>(
    defaultPoint?.id ?? pickupPoints[0]?.id ?? "",
  );
  const [cep, setCep] = useState("");
  const [address, setAddress] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [addressComplement, setAddressComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPontoMode = deliveryMode === "PONTO";

  // Ponto parceiro não tem cozinha quente — só congelados saem daqui
  // (empório tem fluxo próprio em /emporio/encomenda). Itens quentes já
  // selecionados saem do carrinho automaticamente ao trocar pra PONTO.
  const visibleCatalog = useMemo(
    () => (isPontoMode ? catalog.filter(elegivelParaPontoParceiro) : catalog),
    [catalog, isPontoMode],
  );


  // Acordeão das categorias: a primeira com itens começa aberta, o resto
  // recolhido — o usuário expande só o que interessa.
  const firstCat = useMemo(
    () => CATEGORY_ORDER.find((c) => visibleCatalog.some((it) => it.category === c)),
    [visibleCatalog],
  );

  const cartItems = useMemo(
    () =>
      visibleCatalog
        .map((it) => ({ item: it, quantity: qty[keyOf(it)] ?? 0 }))
        .filter((x) => x.quantity > 0),
    [visibleCatalog, qty],
  );

  const subtotalCents = cartItems.reduce(
    (acc, c) => acc + c.item.priceCents * c.quantity,
    0,
  );
  const count = cartItems.reduce((acc, c) => acc + c.quantity, 0);

  function inc(it: CatalogItem) {
    setQty((cur) => ({ ...cur, [keyOf(it)]: (cur[keyOf(it)] ?? 0) + 1 }));
  }
  function dec(it: CatalogItem) {
    setQty((cur) => {
      const current = cur[keyOf(it)] ?? 0;
      if (current <= 0) return cur;
      if (current === 1) {
        const { [keyOf(it)]: _omit, ...rest } = cur;
        void _omit;
        return rest;
      }
      return { ...cur, [keyOf(it)]: current - 1 };
    });
  }

  const isDelivery = deliveryMode === "DELIVERY";
  const isPonto = deliveryMode === "PONTO";
  const selectedPoint = pickupPoints.find((p) => p.id === pickupPointId) ?? null;
  const canSubmit =
    count > 0 &&
    customerName.trim().length > 0 &&
    customerPhone.trim().length > 0 &&
    !!requestedFor &&
    (!isPonto || !!selectedPoint) &&
    (!isDelivery ||
      (address.trim().length > 0 &&
        neighborhood.trim().length > 0 &&
        // Só completude do campo; se o CEP é atendido quem decide é o servidor.
        normalizeCep(cep).length === 8));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setError(null);
    setSubmitting(true);
    // DATA/ORDERREQUEST-IDEMPOTENCY-01: chave da tentativa, estável para retries do mesmo payload.
    const sig = JSON.stringify({
      items: cartItems.map((c) => [c.item.kind, c.item.id, c.quantity]),
      name: customerName, phone: customerPhone, requestedFor, mode: deliveryMode, ponto: pickupPointId,
      cep: isDelivery ? normalizeCep(cep) : null,
    });
    if (!submissionRef.current || submissionRef.current.sig !== sig) {
      submissionRef.current = {
        sig,
        key: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
    }
    const submissionId = submissionRef.current.key;
    try {
      const res = await fetch("/api/public/order-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerPhone,
          submissionId,
          requestedFor,
          deliveryMode: isPonto ? "PICKUP" : deliveryMode,
          pickupPointId: isPonto ? pickupPointId : undefined,
          cep: isDelivery ? normalizeCep(cep) : undefined,
          address: isDelivery ? address : undefined,
          addressNumber: isDelivery ? addressNumber : undefined,
          addressComplement: isDelivery ? addressComplement : undefined,
          neighborhood: isDelivery ? neighborhood : undefined,
          reference: isDelivery ? reference : undefined,
          notes,
          items: cartItems.map((c) => ({
            productId: c.item.kind === "PRODUTO" ? c.item.id : null,
            comboId: c.item.kind === "COMBO" ? c.item.id : null,
            quantity: c.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Erro ao enviar encomenda.");
        setSubmitting(false);
        return;
      }
      trackLead("encomenda", subtotalCents / 100, data.id);
      router.push(`/encomenda/${data.id}`);
    } catch {
      setError("Falha de conexão. Tente novamente.");
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        {/* Ponto parceiro: só congelados (cozinha quente é só em Jaú) */}
        {isPonto && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p>
              No <strong>ponto parceiro</strong> entregamos{" "}
              <strong>congelados</strong> e itens do empório — a cozinha quente
              (assados e acompanhamentos) é só com retirada ou delivery em Jaú.
            </p>
            {/* Quando ESTE já é o fluxo do ponto, o atalho apontaria para a própria
                página — explicação sem link é melhor do que link que não leva a lugar
                nenhum (RC3-A.2). */}
            {!ehFluxoDoPonto && (
              <Link
                href={`/emporio/encomenda${selectedPoint ? `?ponto=${selectedPoint.slug}` : ""}`}
                className="mt-1.5 inline-block font-semibold text-roxa-700 hover:underline"
              >
                Ver queijos, doces e quitutes do empório →
              </Link>
            )}
          </div>
        )}

        {/* Atalho pros congelados (categoria fica no meio do acordeão) */}
        {!isPonto && visibleCatalog.some((it) => it.category === "CONGELADOS") && (
          <button
            type="button"
            onClick={() => {
              setOpenCats((cur) => ({ ...cur, CONGELADOS: true }));
              document
                .getElementById("cat-CONGELADOS")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-left text-sm text-sky-900 transition hover:bg-sky-100"
          >
            <span>
              🧊 <strong>Congelados da Casa</strong>: salgados, quibes e
              tortas por peso, prontos pra fritar ou assar.
            </span>
            <span className="shrink-0 font-semibold text-sky-700">Ver ↓</span>
          </button>
        )}

        {/* Items agrupados por categoria */}
        {(() => {
          const byCat = new Map<CategoryKey, CatalogItem[]>();
          for (const it of visibleCatalog) {
            const arr = byCat.get(it.category) ?? [];
            arr.push(it);
            byCat.set(it.category, arr);
          }
          const sections = CATEGORY_ORDER.filter((c) => (byCat.get(c)?.length ?? 0) > 0);
          if (sections.length === 0)
            return (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-sm text-slate-600">
                {isPonto ? (
                  // O ponto parceiro vende congelados/empório, e desde o RC2 essa família
                  // tem UMA casa comercial: o Empório. Em vez de um beco sem saída, o
                  // cliente vai direto para o fluxo que atende o ponto dele.
                  <>
                    O ponto parceiro entrega congelados e itens do empório.{" "}
                    <Link
                      href={`/emporio/encomenda${selectedPoint ? `?ponto=${selectedPoint.slug}` : ""}`}
                      className="font-semibold text-roxa-700 underline underline-offset-2 hover:text-roxa-900"
                    >
                      Encomendar no{selectedPoint ? ` ${selectedPoint.name}` : " ponto parceiro"} →
                    </Link>
                  </>
                ) : (
                  "Nenhum item disponível pra encomenda no momento."
                )}
              </div>
            );
          return (
            <div className="space-y-5">
              {sections.map((cat) => {
                const items = byCat.get(cat) ?? [];
                const open = isCatOpen(cat);
                const selectedInCat = items.reduce(
                  (acc, it) => acc + (qty[keyOf(it)] ?? 0),
                  0,
                );
                return (
                  <section
                    key={cat}
                    id={`cat-${cat}`}
                    className="scroll-mt-20 rounded-xl border border-roxa-100 bg-white shadow-sm"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCat(cat)}
                      aria-expanded={open}
                      className={`flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition hover:bg-roxa-50/60 ${
                        open ? "border-b border-roxa-100" : ""
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <h2 className="font-serif text-lg font-semibold text-roxa-900">
                          {CATEGORY_LABEL[cat]}
                        </h2>
                        {selectedInCat > 0 && (
                          <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800">
                            {selectedInCat} selecionado{selectedInCat === 1 ? "" : "s"}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 text-xs text-slate-500">
                        {items.length} {items.length === 1 ? "item" : "itens"}
                        <ChevronDown
                          className={`h-4 w-4 text-roxa-700 transition-transform ${
                            open ? "rotate-180" : ""
                          }`}
                        />
                      </span>
                    </button>
                    {open && (
                    <ul className="divide-y divide-roxa-50">
                      {items.map((it) => {
                        const current = qty[keyOf(it)] ?? 0;
                        return (
                          <li
                            key={keyOf(it)}
                            className="flex items-start gap-3 p-4"
                          >
                            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md bg-roxa-50">
                              {it.imageUrl ? (
                                <Image
                                  src={it.imageUrl}
                                  alt={it.name}
                                  fill
                                  sizes="80px"
                                  className="object-cover"
                                  unoptimized
                                />
                              ) : (
                                <div className="grid h-full w-full place-items-center text-roxa-300">
                                  <ImageOff className="h-6 w-6" />
                                </div>
                              )}
                            </div>
                            <div className="flex-1 min-w-0 space-y-1">
                              <p className="font-semibold text-slate-900">
                                {it.name}
                              </p>
                              {it.description && (
                                <p className="text-xs text-slate-600 line-clamp-2">
                                  {it.description}
                                </p>
                              )}
                              <p className="text-sm font-semibold text-roxa-700">
                                {fmt(it.priceCents)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 rounded-md border border-roxa-200">
                              <button
                                type="button"
                                onClick={() => dec(it)}
                                disabled={current === 0}
                                className="p-2 text-roxa-700 hover:bg-roxa-50 disabled:cursor-not-allowed disabled:opacity-40"
                                aria-label="Diminuir"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-[2ch] text-center text-sm font-semibold tabular-nums">
                                {current}
                              </span>
                              <button
                                type="button"
                                onClick={() => inc(it)}
                                className="p-2 text-roxa-700 hover:bg-roxa-50"
                                aria-label="Aumentar"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    )}
                  </section>
                );
              })}
            </div>
          );
        })()}

        {/* Cliente */}
        <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm space-y-4">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">Seus dados</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Nome completo" required>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.currentTarget.value)}
                className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                placeholder="João da Silva"
              />
            </Field>
            <Field label="Telefone (com DDD)" required>
              <input
                type="tel"
                required
                inputMode="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.currentTarget.value)}
                className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                placeholder="(11) 99999-9999"
              />
            </Field>
          </div>
        </section>

        {/* Data + modalidade */}
        <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm space-y-4">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">
            Quando e como
          </h2>
          <Field
            label="Data e hora desejada"
            required
            hint={leadTimeNotice(leadHours) ?? undefined}
          >
            <input
              type="datetime-local"
              required
              min={minDate}
              value={requestedFor}
              onChange={(e) => setRequestedFor(e.currentTarget.value)}
              className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
            />
          </Field>
          <div className="flex flex-wrap gap-3">
            {pickupEnabled && (
              <ModeButton
                label="🛍 Retirar no local"
                active={deliveryMode === "PICKUP"}
                onClick={() => setDeliveryMode("PICKUP")}
              />
            )}
            {deliveryEnabled && (
              <ModeButton
                label="🛵 Delivery"
                active={deliveryMode === "DELIVERY"}
                onClick={() => setDeliveryMode("DELIVERY")}
              />
            )}
            {pontoDisponivel && (
              <ModeButton
                label="📍 Ponto parceiro"
                active={isPonto}
                onClick={() => setDeliveryMode("PONTO")}
              />
            )}
          </div>
          {isPonto && (
            <div className="space-y-2 rounded-lg border border-roxa-200 bg-roxa-50/50 p-3">
              {pickupPoints.length > 1 ? (
                <Field label="Escolha o ponto de retirada" required>
                  <select
                    value={pickupPointId}
                    onChange={(e) => setPickupPointId(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                  >
                    {pickupPoints.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <p className="text-sm font-semibold text-roxa-900">
                  📍 {selectedPoint?.name}
                </p>
              )}
              {selectedPoint?.schedule && (
                <p className="text-xs text-slate-600">{selectedPoint.schedule}</p>
              )}
            </div>
          )}
          {isDelivery && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <p className="text-sm font-medium text-slate-700">Endereço de entrega</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="CEP" required hint="Entregamos em Jaú.">
                  <input
                    type="text"
                    required={isDelivery}
                    inputMode="numeric"
                    autoComplete="postal-code"
                    value={cep}
                    onChange={(e) => setCep(formatCep(e.currentTarget.value))}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="17200-000"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="Endereço (rua)" required className="md:col-span-2">
                  <input
                    type="text"
                    required={isDelivery}
                    value={address}
                    onChange={(e) => setAddress(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Rua das Flores"
                  />
                </Field>
                <Field label="Número">
                  <input
                    type="text"
                    value={addressNumber}
                    onChange={(e) => setAddressNumber(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="123"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="Bairro" required>
                  <input
                    type="text"
                    required={isDelivery}
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Centro"
                  />
                </Field>
                <Field label="Complemento">
                  <input
                    type="text"
                    value={addressComplement}
                    onChange={(e) => setAddressComplement(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Apto 12"
                  />
                </Field>
              </div>
              <Field label="Ponto de referência">
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.currentTarget.value)}
                  className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                  placeholder="Próximo à praça"
                />
              </Field>
            </div>
          )}
          <Field label="Observações" hint="Ocasião, restrições, troca de item, etc.">
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.currentTarget.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
            />
          </Field>
        </section>
      </div>

      {/* Resumo */}
      <aside className="lg:sticky lg:top-20 lg:self-start space-y-4">
        <div className="rounded-xl border-2 border-roxa-200 bg-white p-5 shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
            <Package className="h-3 w-3" />
            Encomenda
          </div>
          <h2 className="mt-2 font-serif text-xl font-semibold text-roxa-900">Resumo</h2>

          {cartItems.length === 0 ? (
            <p className="mt-4 rounded-md border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">
              Adicione pelo menos um item.
            </p>
          ) : (
            <ul className="mt-4 space-y-1.5">
              {cartItems.map((c) => (
                <li key={keyOf(c.item)} className="flex justify-between gap-2 text-sm">
                  <span className="text-slate-700">
                    {c.quantity}× {c.item.name}
                  </span>
                  <span className="tabular-nums text-slate-900">
                    {fmt(c.item.priceCents * c.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {isDelivery && deliveryFee > 0 && (
            <div className="mt-3 flex justify-between text-sm text-slate-600">
              <span>Taxa de entrega</span>
              <span className="tabular-nums">{fmt(deliveryFee * 100)}</span>
            </div>
          )}
          <div className="mt-4 flex justify-between border-t border-slate-200 pt-3 text-base font-semibold text-slate-900">
            <span>Estimativa</span>
            <span className="tabular-nums">
              {fmt(
                subtotalCents +
                  (isDelivery ? Math.round(deliveryFee * 100) : 0),
              )}
            </span>
          </div>

          {requestedFor && (
            <div className="mt-3 inline-flex items-start gap-2 rounded-md bg-roxa-50 px-3 py-2 text-xs text-roxa-900 w-full">
              <Calendar className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                Para{" "}
                <strong>
                  {new Intl.DateTimeFormat("pt-BR", {
                    weekday: "short",
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  }).format(new Date(requestedFor))}
                </strong>
                <span className="block text-[11px] text-roxa-800 mt-0.5">
                  {isPonto
                    ? `Retirada: ${selectedPoint?.name ?? "ponto parceiro"}`
                    : isDelivery
                      ? "Delivery"
                      : "Retirada no local"}
                </span>
              </span>
            </div>
          )}

          <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <p>
              Sua encomenda fica <strong>pendente</strong> até a Casa Roxa
              confirmar pelo WhatsApp. Pagamento combinado caso a caso.
            </p>
          </div>

          {error && (
            <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit || submitting}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <ShoppingBag className="h-4 w-4" />
            {submitting ? "Enviando…" : "Enviar encomenda"}
          </button>
          <p className="mt-2 inline-flex items-center justify-center gap-1 w-full text-center text-[11px] leading-relaxed text-slate-500">
            <Clock className="h-3 w-3" /> Resposta em algumas horas pelo WhatsApp.
          </p>
        </div>

        <Link
          href="/cardapio"
          className="flex items-center justify-center gap-1.5 text-sm text-slate-500 hover:text-roxa-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Voltar ao cardápio
        </Link>
      </aside>
    </form>
  );
}

function Field({
  label,
  required,
  hint,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <label className="text-xs font-medium text-slate-700">
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function ModeButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "rounded-md border-2 border-roxa-700 bg-roxa-50 px-5 py-3 text-sm font-semibold text-roxa-800"
          : "rounded-md border border-slate-200 bg-white px-5 py-3 text-sm font-medium text-slate-600 hover:border-roxa-300"
      }
    >
      {label}
    </button>
  );
}
