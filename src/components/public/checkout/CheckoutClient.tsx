"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  ImageOff,
  LogOut,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import Image from "next/image";
import { useCart, cartKeyOf } from "@/components/public/cart/CartProvider";
import { cartNeedsKitchen, itemUnitPrice } from "@/lib/cart";
import {
  isDeliverableCep,
  formatCep,
  normalizeCep,
  DELIVERY_AREA_LABEL,
} from "@/lib/delivery-area";
import type { KitchenDaySlots } from "@/lib/kitchen-schedule";
import { trackBeginCheckout } from "@/lib/analytics-events";
import { validateCouponAction } from "@/server/actions/coupons";
import { buildScheduledOrderRequestPayload } from "@/domain/checkout-payload";
import { OtpLoginDialog } from "@/components/public/auth/OtpLoginDialog";
import { ConfirmOrderDialog } from "./ConfirmOrderDialog";
import { UpsellSuggestions } from "./UpsellSuggestions";

type SiteSettingsForCheckout = {
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  asaasEnabled: boolean;
  deliveryFeeNote: string | null;
  /// Valor da taxa de entrega automática (0 = não cobra).
  deliveryFee: number;
  minimumOrderValue: number | null;
  whatsappNumber: string | null;
};

type KitchenScheduleForCheckout = {
  enabled: boolean;
  daysLabel: string | null;
  hoursSummary: string | null;
  days: KitchenDaySlots[];
};

type DeliveryMode = "PICKUP" | "DELIVERY";

/** Como o cliente quer pagar:
 *   - WHATSAPP: combinar pelo WhatsApp depois (jeito atual)
 *   - PIX_ONLINE: pagar agora via Asaas com QR PIX
 *   - CARD_ONLINE: pagar agora via Asaas com cartão de crédito
 */
type PaymentMode = "WHATSAPP" | "PIX_ONLINE" | "CARD_ONLINE";

const fmt = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

/** Recebe phone do banco (só dígitos com DDI: 5514999991234) e formata
 *  pra mostrar no campo: (14) 99999-1234. */
function formatPhoneForDisplay(raw: string): string {
  const d = raw.replace(/\D+/g, "");
  // Remove DDI 55 se tiver
  const local = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return local;
}

export function CheckoutClient({
  settings,
  kitchenSchedule,
}: {
  settings: SiteSettingsForCheckout;
  kitchenSchedule: KitchenScheduleForCheckout;
}) {
  const router = useRouter();
  const { cart, count, total, hydrated, setQty, remove, clear } = useCart();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);

  // Agendamento: se o carrinho tem item que depende da cozinha e o
  // agendamento está ligado, o pedido vira encomenda com data/hora escolhida.
  const needsKitchen =
    hydrated && kitchenSchedule.enabled && cartNeedsKitchen(cart);
  const hasSlots = kitchenSchedule.days.length > 0;
  const [scheduleSlot, setScheduleSlot] = useState<string | null>(null);
  const [scheduleDayKey, setScheduleDayKey] = useState<string | null>(
    kitchenSchedule.days[0]?.dateLabel ?? null,
  );
  const activeDay =
    kitchenSchedule.days.find((d) => d.dateLabel === scheduleDayKey) ??
    kitchenSchedule.days[0] ??
    null;

  // Form state
  const initialMode: DeliveryMode = settings.pickupEnabled
    ? "PICKUP"
    : settings.deliveryEnabled
      ? "DELIVERY"
      : "PICKUP";
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(initialMode);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("WHATSAPP");
  const [cep, setCep] = useState("");
  const [cepLoading, setCepLoading] = useState(false);
  const [address, setAddress] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [addressComplement, setAddressComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [reference, setReference] = useState("");
  const [paymentHint, setPaymentHint] = useState("");
  const [notes, setNotes] = useState("");

  // Cupom
  const [couponInput, setCouponInput] = useState("");
  const [couponApplied, setCouponApplied] = useState<{
    code: string;
    discount: number;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);

  // Identificação do cliente (sessão via OTP)
  const [authedCustomer, setAuthedCustomer] = useState<{
    id: string;
    name: string;
    phone: string;
  } | null>(null);
  const [otpOpen, setOtpOpen] = useState(false);
  /** Marca quando o endereço foi pré-carregado do cadastro — gatilho do
   *  banner amarelo e do aviso reforçado no modal de confirmação. */
  const [addressFromCustomer, setAddressFromCustomer] = useState(false);
  // Modal de dupla confirmação
  const [confirmOpen, setConfirmOpen] = useState(false);

  /** Carrega dados do cliente autenticado (cookie de sessão) e
   *  pré-preenche o formulário. Não roda se o cliente já começou a
   *  digitar manualmente (evita sobrescrever entrada em curso). */
  async function loadAuthedCustomer(force = false) {
    try {
      const res = await fetch("/api/public/me", { cache: "no-store" });
      const data = await res.json();
      if (!data.ok || !data.authenticated) {
        setAuthedCustomer(null);
        return;
      }
      const c = data.customer;
      setAuthedCustomer({ id: c.id, name: c.name, phone: c.phone });
      // Só pré-preenche se forçado (logo após OTP) OU se os campos
      // estiverem vazios (visita nova sem ter mexido)
      if (force || (!customerName && !customerPhone)) {
        setCustomerName(c.name);
        setCustomerPhone(formatPhoneForDisplay(c.phone));
        if (c.address) setAddress(c.address);
        if (c.addressNumber) setAddressNumber(c.addressNumber);
        if (c.addressComplement) setAddressComplement(c.addressComplement);
        if (c.neighborhood) setNeighborhood(c.neighborhood);
        if (c.reference) setReference(c.reference);
        if (c.address || c.neighborhood) {
          setAddressFromCustomer(true);
          // Se cliente tem endereço cadastrado, presume delivery
          if (settings.deliveryEnabled) setDeliveryMode("DELIVERY");
        }
      }
    } catch {
      /* ignora — sessão expirada ou sem rede */
    }
  }

  async function handleLogout() {
    try {
      await fetch("/api/public/logout", { method: "POST" });
    } catch {
      /* ignora */
    }
    setAuthedCustomer(null);
    setAddressFromCustomer(false);
  }

  // Quando o cliente edita o endereço manualmente, remove o aviso amarelo
  function markAddressEdited() {
    if (addressFromCustomer) setAddressFromCustomer(false);
  }

  // Entrega só na área atendida (Jaú). Retirada não usa CEP.
  const cepDigits = normalizeCep(cep);
  const cepDeliverable = isDeliverableCep(cep);
  const cepOutOfArea = cepDigits.length === 8 && !cepDeliverable;

  // Busca endereço no ViaCEP quando o CEP fica completo (8 dígitos).
  async function lookupCep(rawCep: string) {
    const digits = normalizeCep(rawCep);
    if (digits.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = (await res.json()) as {
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        erro?: boolean;
      };
      if (data && !data.erro) {
        if (data.logradouro) setAddress(data.logradouro);
        if (data.bairro) setNeighborhood(data.bairro);
        markAddressEdited();
      }
    } catch {
      /* ViaCEP fora do ar — cliente preenche à mão, sem travar */
    } finally {
      setCepLoading(false);
    }
  }

  // Tenta carregar sessão existente ao montar
  useEffect(() => {
    loadAuthedCustomer(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Marketing: begin_checkout/InitiateCheckout — 1x por montagem, quando o
  // carrinho hidratar com itens.
  const [checkoutTracked, setCheckoutTracked] = useState(false);
  useEffect(() => {
    if (checkoutTracked || !hydrated || cart.items.length === 0) return;
    setCheckoutTracked(true);
    trackBeginCheckout(
      cart.items.map((it) => ({
        id: it.id,
        name: it.name,
        price: it.price,
        quantity: it.quantity,
      })),
      total,
    );
  }, [checkoutTracked, hydrated, cart.items, total]);

  // Persist form em sessionStorage pra não perder ao trocar página
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("casaroxa.checkout.v1");
      if (raw) {
        const d = JSON.parse(raw);
        if (d.customerName) setCustomerName(d.customerName);
        if (d.customerPhone) setCustomerPhone(d.customerPhone);
        if (d.deliveryMode) setDeliveryMode(d.deliveryMode);
        if (d.cep) setCep(d.cep);
        if (d.address) setAddress(d.address);
        if (d.addressNumber) setAddressNumber(d.addressNumber);
        if (d.addressComplement) setAddressComplement(d.addressComplement);
        if (d.neighborhood) setNeighborhood(d.neighborhood);
        if (d.reference) setReference(d.reference);
        if (d.paymentHint) setPaymentHint(d.paymentHint);
        if (d.notes) setNotes(d.notes);
      }
    } catch {
      /* ignora */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        "casaroxa.checkout.v1",
        JSON.stringify({
          customerName,
          customerPhone,
          deliveryMode,
          cep,
          address,
          addressNumber,
          addressComplement,
          neighborhood,
          reference,
          paymentHint,
          notes,
        }),
      );
    } catch {
      /* ignora */
    }
  }, [
    customerName,
    customerPhone,
    deliveryMode,
    cep,
    address,
    addressNumber,
    addressComplement,
    neighborhood,
    reference,
    paymentHint,
    notes,
  ]);

  // Captura de carrinho abandonado: debounce 3s após digitar phone válido
  // (10+ dígitos) com items no carrinho. POSTa pra /api/public/abandoned-cart
  // que faz upsert idempotente por phone.
  useEffect(() => {
    if (count === 0) return;
    const digits = customerPhone.replace(/\D+/g, "");
    if (digits.length < 10) return;
    const timer = setTimeout(() => {
      fetch("/api/public/abandoned-cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerPhone: digits,
          customerName: customerName.trim() || null,
          items: cart.items.map((it) => ({
            kind: it.kind,
            id: it.id,
            name: it.name,
            price: it.price,
            quantity: it.quantity,
          })),
        }),
      }).catch(() => {
        /* fire-and-forget */
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, [customerPhone, customerName, count, cart.items]);

  const minOrder = settings.minimumOrderValue ?? 0;
  const belowMinimum = minOrder > 0 && total < minOrder;

  const couponDiscount = couponApplied?.discount ?? 0;
  const deliveryFee = deliveryMode === "DELIVERY" ? settings.deliveryFee : 0;
  const finalTotal = Math.max(0, total + deliveryFee - couponDiscount);

  // Revalida cupom quando o subtotal mudar (carrinho alterado).
  // Se o pedido cair abaixo do mínimo do cupom, ele é removido com aviso.
  useEffect(() => {
    if (!couponApplied) return;
    if (total <= 0) {
      setCouponApplied(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await validateCouponAction(couponApplied.code, total);
      if (cancelled) return;
      const data = res.ok ? res.data : undefined;
      if (!data || !data.valid) {
        setCouponApplied(null);
        setCouponError(
          data && !data.valid
            ? data.error
            : "Cupom não pôde ser mantido com o novo valor do pedido.",
        );
        return;
      }
      // Atualiza só se o desconto mudou (evita re-render desnecessário).
      if (data.discount !== couponApplied.discount) {
        setCouponApplied({ code: couponApplied.code, discount: data.discount });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [total, couponApplied]);

  async function applyCoupon() {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const res = await validateCouponAction(code, total);
      if (!res.ok) {
        setCouponError(res.error);
        return;
      }
      if (!res.data?.valid) {
        setCouponError(res.data?.error ?? "Cupom inválido.");
        return;
      }
      setCouponApplied({
        code: res.data.coupon.code,
        discount: res.data.discount,
      });
      setCouponInput("");
    } finally {
      setCouponBusy(false);
    }
  }

  function removeCoupon() {
    setCouponApplied(null);
    setCouponError(null);
  }

  const canSubmit = useMemo(() => {
    if (count === 0) return false;
    if (belowMinimum) return false;
    if (!customerName.trim() || !customerPhone.trim()) return false;
    if (deliveryMode === "DELIVERY") {
      if (!address.trim() || !neighborhood.trim()) return false;
      // Entrega só na área atendida (Jaú).
      if (!cepDeliverable) return false;
    }
    // Item de cozinha exige um horário agendado válido.
    if (needsKitchen) {
      if (!hasSlots || !scheduleSlot) return false;
    }
    return true;
  }, [
    count,
    belowMinimum,
    customerName,
    customerPhone,
    deliveryMode,
    address,
    neighborhood,
    cepDeliverable,
    needsKitchen,
    hasSlots,
    scheduleSlot,
  ]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    // Abre o modal de confirmação (última conferida do endereço).
    setError(null);
    setConfirmOpen(true);
  }

  // DATA/*-SUBMISSION-IDEMPOTENCY-01: chave da TENTATIVA de checkout. Estável para retries/double-click
  // do MESMO payload; rotaciona quando o cliente muda materialmente (itens/contato/contexto/cupom).
  // O servidor é a garantia (claim UNIQUE) — isto só transporta a intenção.
  function nextSubmissionId(): string {
    const sig = JSON.stringify({
      items: cart.items.map((i) => [i.kind, i.id, i.quantity, (i.addons ?? []).map((a) => [a.addonId, a.quantity])]),
      name: customerName, phone: customerPhone, mode: deliveryMode,
      slot: needsKitchen ? scheduleSlot : null, coupon: couponApplied?.code ?? null,
    });
    if (!submissionRef.current || submissionRef.current.sig !== sig) {
      const key =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      submissionRef.current = { sig, key };
    }
    return submissionRef.current.key;
  }

  async function actuallySubmit() {
    setError(null);
    setSubmitting(true);
    const submissionId = nextSubmissionId();

    // Caminho agendado: carrinho com item de cozinha → vira encomenda com a
    // data/hora escolhida (pipeline de OrderRequest, admin confirma). O
    // pagamento é combinado na confirmação, como nas demais encomendas.
    if (needsKitchen) {
      try {
        const res = await fetch("/api/public/order-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            buildScheduledOrderRequestPayload({
              customerName,
              customerPhone,
              submissionId,
              requestedFor: scheduleSlot!,
              deliveryMode,
              cep,
              address,
              addressNumber,
              addressComplement,
              neighborhood,
              reference,
              notes,
              // P3: cupom também existe no caminho agendado — a intenção vai
              // junto e o desconto é lançado por quem aprova a encomenda.
              couponCode: couponApplied?.code ?? null,
              items: cart.items.map((i) => ({
                id: i.id,
                kind: i.kind,
                quantity: i.quantity,
                addons: i.addons,
              })),
            }),
          ),
        });
        const data = await res.json();
        if (!data.ok) {
          setError(data.error ?? "Erro ao agendar o pedido.");
          setSubmitting(false);
          setConfirmOpen(false);
          return;
        }
        clear();
        try {
          sessionStorage.removeItem("casaroxa.checkout.v1");
        } catch {
          /* ignora */
        }
        router.push(`/encomenda/${data.id}`);
        return;
      } catch {
        setError("Falha de conexão. Tente novamente.");
        setSubmitting(false);
        setConfirmOpen(false);
        return;
      }
    }

    try {
      const res = await fetch("/api/public/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerPhone,
          submissionId,
          deliveryMode,
          cep: deliveryMode === "DELIVERY" ? cep : undefined,
          address: deliveryMode === "DELIVERY" ? address : undefined,
          addressNumber: deliveryMode === "DELIVERY" ? addressNumber : undefined,
          addressComplement:
            deliveryMode === "DELIVERY" ? addressComplement : undefined,
          neighborhood: deliveryMode === "DELIVERY" ? neighborhood : undefined,
          reference: deliveryMode === "DELIVERY" ? reference : undefined,
          paymentHint,
          notes,
          couponCode: couponApplied?.code ?? undefined,
          items: cart.items.map((i) => ({
            id: i.id,
            kind: i.kind,
            quantity: i.quantity,
            addons: i.addons
              ?.filter((a) => a.quantity > 0)
              .map((a) => ({ addonId: a.addonId, quantity: a.quantity })),
          })),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Erro ao enviar pedido.");
        setSubmitting(false);
        return;
      }
      // Guarda dados do pedido na sessionStorage pra exibir na página de sucesso
      try {
        sessionStorage.setItem(
          "casaroxa.lastOrder.v1",
          JSON.stringify({
            saleNumber: data.saleNumber,
            saleId: data.saleId,
            subtotal: data.subtotal,
            couponCode: data.couponCode,
            couponDiscount: data.couponDiscount,
            total: data.total,
            whatsappLink: data.whatsappLink,
            trackingUrl: data.trackingUrl,
          }),
        );
        sessionStorage.removeItem("casaroxa.checkout.v1");
      } catch {
        /* ignora */
      }
      // Limpa o carrinho via contexto — atualiza o estado E o localStorage.
      // (Apenas remover do localStorage não bastava: o useEffect persist do
      // CartProvider re-escreveria o cart antigo em renders subsequentes.)
      clear();
      try {
        localStorage.removeItem("casaroxa.cart.v2");
      } catch {
        /* ignora */
      }

      // Se cliente escolheu pagamento online, vai pra página de pagamento.
      if (paymentMode !== "WHATSAPP") {
        router.push(
          `/checkout/pagamento/${data.saleId}?method=${paymentMode === "PIX_ONLINE" ? "PIX" : "CREDIT_CARD"}`,
        );
        return;
      }

      router.push("/checkout/sucesso");
    } catch {
      setError("Falha de conexão. Tente novamente.");
      setSubmitting(false);
      setConfirmOpen(false);
    }
  }

  // ---------- Render ----------

  if (!hydrated) {
    return <p className="text-sm text-slate-500">Carregando carrinho…</p>;
  }

  if (count === 0) {
    return (
      <div className="rounded-xl border border-dashed border-roxa-200 bg-white p-10 text-center">
        <ShoppingBag className="mx-auto h-10 w-10 text-roxa-300" />
        <h2 className="mt-3 font-serif text-2xl font-semibold text-roxa-900">
          Seu carrinho está vazio
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Que tal escolher algo no cardápio?
        </p>
        <Link
          href="/cardapio"
          className="mt-4 inline-flex items-center gap-2 rounded-md bg-roxa-700 px-5 py-3 text-sm font-semibold text-white hover:bg-roxa-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Ir para o cardápio
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* Coluna esquerda: items + form */}
      <div className="space-y-6 lg:col-span-2">
        <section className="rounded-xl border border-roxa-100 bg-white shadow-sm">
          <header className="flex items-center justify-between border-b border-roxa-100 px-5 py-4">
            <h2 className="font-serif text-xl font-semibold text-roxa-900">
              Seu pedido
            </h2>
            <Link
              href="/cardapio"
              className="text-xs font-medium text-roxa-700 hover:underline"
            >
              + Adicionar mais
            </Link>
          </header>
          <ul className="divide-y divide-roxa-50">
            {cart.items.map((it) => {
              const key = cartKeyOf(it);
              const unit = itemUnitPrice(it);
              const lineTotal = unit * it.quantity;
              return (
                <li key={key} className="flex items-center gap-3 p-4">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-roxa-50">
                    {it.imageUrl ? (
                      <Image
                        src={it.imageUrl}
                        alt={it.name}
                        fill
                        sizes="64px"
                        className="object-cover"
                        unoptimized
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center text-roxa-300">
                        <ImageOff className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="truncate font-medium text-slate-900">{it.name}</p>
                    {it.addons && it.addons.length > 0 && (
                      <p className="truncate text-[11px] text-roxa-600">
                        {it.addons
                          .filter((a) => a.quantity > 0)
                          .map((a) => `${a.quantity}× ${a.name}`)
                          .join(" · ")}
                      </p>
                    )}
                    <p className="text-xs text-slate-500">{fmt(unit)} cada</p>
                  </div>
                  <div className="flex items-center gap-1 rounded-md border border-roxa-200">
                    <button
                      type="button"
                      onClick={() => setQty(key, it.quantity - 1)}
                      className="p-2 text-roxa-700 hover:bg-roxa-50"
                      aria-label="Diminuir"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[2ch] text-center text-sm font-semibold tabular-nums">
                      {it.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQty(key, it.quantity + 1)}
                      className="p-2 text-roxa-700 hover:bg-roxa-50"
                      aria-label="Aumentar"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="w-20 text-right text-sm font-semibold tabular-nums text-slate-900">
                    {fmt(lineTotal)}
                  </div>
                  <button
                    type="button"
                    onClick={() => remove(key)}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    aria-label="Remover"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Upsells: sugestões de items complementares ao cart atual */}
        <UpsellSuggestions />

        {/* Identificação por OTP (opcional, atalho pra clientes recorrentes) */}
        {authedCustomer ? (
          <section className="rounded-xl border border-green-200 bg-green-50 p-4 shadow-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 place-items-center rounded-full bg-green-100 text-green-700">
                <UserCheck className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-green-900">
                  Olá, {authedCustomer.name.split(/\s+/)[0]}! 👋
                </p>
                <p className="text-[11px] text-green-800">
                  Seus dados foram carregados do cadastro.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-md border border-green-300 bg-white px-2.5 py-1 text-xs font-medium text-green-800 hover:bg-green-100"
            >
              <LogOut className="h-3 w-3" />
              Sair
            </button>
          </section>
        ) : (
          <section className="rounded-xl border border-roxa-100 bg-roxa-50/40 p-4 shadow-sm flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 place-items-center rounded-full bg-roxa-100 text-roxa-700">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-roxa-900">
                  Já é cliente?
                </p>
                <p className="text-[11px] text-roxa-800">
                  Receba um código no WhatsApp e carregue seus dados.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOtpOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
            >
              Receber código
            </button>
          </section>
        )}

        <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm space-y-4">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">
            Seus dados
          </h2>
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

        <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm space-y-4">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">
            Como você quer receber?
          </h2>
          <div className="flex flex-wrap gap-3">
            {settings.pickupEnabled && (
              <ModeButton
                label="🛍 Retirar no local"
                active={deliveryMode === "PICKUP"}
                onClick={() => setDeliveryMode("PICKUP")}
              />
            )}
            {settings.deliveryEnabled && (
              <ModeButton
                label="🛵 Delivery"
                active={deliveryMode === "DELIVERY"}
                onClick={() => setDeliveryMode("DELIVERY")}
              />
            )}
          </div>

          {deliveryMode === "DELIVERY" && (
            <div className="space-y-3">
              {settings.deliveryFeeNote && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {settings.deliveryFeeNote}
                </p>
              )}
              {addressFromCustomer && (
                <div className="flex items-start gap-2 rounded-md border-2 border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Endereço carregado do seu cadastro.
                    </p>
                    <p className="mt-0.5">
                      Está pedindo de outro lugar HOJE? Confira e edite antes de
                      finalizar.
                    </p>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="CEP" required>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={cep}
                    onChange={(e) => {
                      const masked = formatCep(e.currentTarget.value);
                      setCep(masked);
                      markAddressEdited();
                      if (normalizeCep(masked).length === 8) lookupCep(masked);
                    }}
                    className={`h-10 w-full rounded-md border bg-white px-3 text-sm focus:outline-none focus:ring-1 ${
                      cepOutOfArea
                        ? "border-red-400 focus:border-red-500 focus:ring-red-500"
                        : "border-slate-300 focus:border-roxa-500 focus:ring-roxa-500"
                    }`}
                    placeholder="17200-000"
                    maxLength={9}
                  />
                </Field>
              </div>
              {cepLoading && (
                <p className="text-xs text-slate-500">Buscando endereço pelo CEP…</p>
              )}
              {cepOutOfArea && (
                <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    No momento entregamos só em{" "}
                    <strong>{DELIVERY_AREA_LABEL}</strong>. Você pode escolher{" "}
                    <strong>Retirada</strong> ou informar um CEP de{" "}
                    {DELIVERY_AREA_LABEL}.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="Endereço (rua)" required className="md:col-span-2">
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => {
                      setAddress(e.currentTarget.value);
                      markAddressEdited();
                    }}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Rua das Flores"
                  />
                </Field>
                <Field label="Número">
                  <input
                    type="text"
                    value={addressNumber}
                    onChange={(e) => {
                      setAddressNumber(e.currentTarget.value);
                      markAddressEdited();
                    }}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="123"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="Bairro" required>
                  <input
                    type="text"
                    required
                    value={neighborhood}
                    onChange={(e) => {
                      setNeighborhood(e.currentTarget.value);
                      markAddressEdited();
                    }}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Centro"
                  />
                </Field>
                <Field label="Complemento">
                  <input
                    type="text"
                    value={addressComplement}
                    onChange={(e) => {
                      setAddressComplement(e.currentTarget.value);
                      markAddressEdited();
                    }}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="Apto 12"
                  />
                </Field>
              </div>
              <Field label="Ponto de referência">
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => {
                    setReference(e.currentTarget.value);
                    markAddressEdited();
                  }}
                  className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                  placeholder="Próximo à praça"
                />
              </Field>
            </div>
          )}
        </section>

        {/* Agendamento: itens da cozinha exigem data/hora de fim de semana */}
        {needsKitchen && (
          <section className="rounded-xl border-2 border-roxa-200 bg-roxa-50/50 p-5 shadow-sm space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-roxa-200 text-roxa-700">
                <CalendarClock className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-serif text-xl font-semibold text-roxa-900">
                  Quando você quer receber?
                </h2>
                <p className="text-sm text-slate-600">
                  Seu pedido tem itens feitos na cozinha
                  {kitchenSchedule.daysLabel
                    ? ` — preparamos ${kitchenSchedule.daysLabel}`
                    : ""}
                  . Escolha o dia e o horário de retirada ou entrega.
                  {kitchenSchedule.hoursSummary && (
                    <> <span className="text-slate-500">({kitchenSchedule.hoursSummary})</span></>
                  )}
                </p>
              </div>
            </div>

            {!hasSlots ? (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Não há horários disponíveis no momento. Fale com a gente no
                WhatsApp pra combinar a data.
              </p>
            ) : (
              <>
                <div>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Dia
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {kitchenSchedule.days.map((d) => (
                      <button
                        type="button"
                        key={d.dateLabel}
                        onClick={() => {
                          setScheduleDayKey(d.dateLabel);
                          setScheduleSlot(null);
                        }}
                        className={
                          d.dateLabel === activeDay?.dateLabel
                            ? "rounded-lg bg-roxa-700 px-3.5 py-2 text-sm font-semibold text-white"
                            : "rounded-lg border border-roxa-200 bg-white px-3.5 py-2 text-sm font-medium text-roxa-800 hover:bg-roxa-100"
                        }
                      >
                        {d.dateLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {activeDay && (
                  <div>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Horário
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeDay.slots.map((s) => (
                        <button
                          type="button"
                          key={s.value}
                          onClick={() => setScheduleSlot(s.value)}
                          className={
                            scheduleSlot === s.value
                              ? "rounded-lg bg-roxa-700 px-3 py-2 text-sm font-semibold text-white tabular-nums"
                              : "rounded-lg border border-roxa-200 bg-white px-3 py-2 text-sm font-medium text-roxa-800 hover:bg-roxa-100 tabular-nums"
                          }
                        >
                          {s.timeLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {scheduleSlot && (
                  <p className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-2 text-sm text-roxa-800 ring-1 ring-roxa-200">
                    <Clock className="h-4 w-4" />
                    Agendado para{" "}
                    <strong>
                      {activeDay?.slots.find((s) => s.value === scheduleSlot)?.label ??
                        ""}
                    </strong>
                  </p>
                )}
              </>
            )}
          </section>
        )}

        <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm space-y-4">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">
            Pagamento e observações
          </h2>

          {/* Pagamento online (Asaas) — indisponível no pedido agendado
              (encomenda): o pagamento é combinado na confirmação. */}
          {settings.asaasEnabled && !needsKitchen && (
            <Field
              label="Como você quer pagar?"
              hint="Pagar online agora confirma o pedido na hora. Combinar pelo WhatsApp mantém o fluxo atual."
            >
              <div className="space-y-2">
                <PaymentOption
                  id="pix"
                  checked={paymentMode === "PIX_ONLINE"}
                  onChange={() => setPaymentMode("PIX_ONLINE")}
                  title="Pagar agora com PIX"
                  description="QR Code instantâneo. Pedido confirma na hora."
                />
                <PaymentOption
                  id="card"
                  checked={paymentMode === "CARD_ONLINE"}
                  onChange={() => setPaymentMode("CARD_ONLINE")}
                  title="Pagar agora com cartão de crédito"
                  description="Checkout seguro do Asaas. Confirmação em segundos."
                />
                <PaymentOption
                  id="whatsapp"
                  checked={paymentMode === "WHATSAPP"}
                  onChange={() => setPaymentMode("WHATSAPP")}
                  title="Combinar pelo WhatsApp depois"
                  description="Você paga na retirada ou entrega — dinheiro, PIX, cartão."
                />
              </div>
            </Field>
          )}

          {paymentMode === "WHATSAPP" && (
            <Field
              label="Forma de pagamento desejada"
              hint="Combinaremos pelo WhatsApp — informamos opções (dinheiro, PIX, cartão)."
            >
              <select
                value={paymentHint}
                onChange={(e) => setPaymentHint(e.currentTarget.value)}
                className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
              >
                <option value="">— sem preferência —</option>
                <option value="Dinheiro">Dinheiro</option>
                <option value="PIX">PIX</option>
                <option value="Cartão de crédito">Cartão de crédito</option>
                <option value="Cartão de débito">Cartão de débito</option>
              </select>
            </Field>
          )}
          <Field label="Observações" hint="Pimenta, retirada de algum item, troco, etc.">
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.currentTarget.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
            />
          </Field>
        </section>
      </div>

      {/* Coluna direita: resumo */}
      <aside className="lg:sticky lg:top-20 lg:self-start space-y-4">
        <div className="rounded-xl border border-roxa-200 bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl font-semibold text-roxa-900">Resumo</h2>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600">Subtotal</span>
              <span className="tabular-nums">{fmt(total)}</span>
            </div>
            {couponApplied && (
              <div className="flex justify-between text-green-700">
                <span className="inline-flex items-center gap-1">
                  <Tag className="h-3.5 w-3.5" />
                  Cupom {couponApplied.code}
                  {needsKitchen && (
                    <span className="text-[11px] text-slate-500">(a confirmar)</span>
                  )}
                </span>
                <span className="tabular-nums">−{fmt(couponDiscount)}</span>
              </div>
            )}
            {deliveryMode === "DELIVERY" && (
              <div className="flex justify-between text-slate-600">
                <span>Taxa de entrega</span>
                <span className="tabular-nums">
                  {deliveryFee > 0 ? fmt(deliveryFee) : "a combinar"}
                </span>
              </div>
            )}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold text-slate-900">
              <span>{needsKitchen && couponApplied ? "Total estimado" : "Total"}</span>
              <span className="tabular-nums">{fmt(finalTotal)}</span>
            </div>
          </div>

          {/* Cupom */}
          <div className="mt-4 border-t border-slate-200 pt-4">
            {couponApplied ? (
              <>
              <div className="flex items-center justify-between rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-4 w-4" />
                  Cupom <strong>{couponApplied.code}</strong> aplicado
                </span>
                <button
                  type="button"
                  onClick={removeCoupon}
                  className="rounded-md p-1 hover:bg-green-100"
                  aria-label="Remover cupom"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {needsKitchen && (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Como é uma encomenda agendada, o cupom é conferido e aplicado
                  quando a Casa Roxa confirmar o pedido — o valor final vem na
                  confirmação.
                </p>
              )}
              </>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">
                  Tem um cupom?
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => {
                      setCouponInput(e.currentTarget.value.toUpperCase());
                      if (couponError) setCouponError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyCoupon();
                      }
                    }}
                    placeholder="DIGITE O CÓDIGO"
                    className="h-10 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-sm uppercase tracking-wide focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                  />
                  <button
                    type="button"
                    onClick={applyCoupon}
                    disabled={couponBusy || !couponInput.trim() || total <= 0}
                    className="rounded-md border border-roxa-300 bg-white px-3 text-sm font-medium text-roxa-700 hover:bg-roxa-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {couponBusy ? "…" : "Aplicar"}
                  </button>
                </div>
                {couponError && (
                  <p className="text-xs text-red-600">{couponError}</p>
                )}
              </div>
            )}
          </div>

          {belowMinimum && (
            <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Pedido mínimo é {fmt(minOrder)}. Faltam{" "}
              <strong>{fmt(minOrder - total)}</strong>.
            </p>
          )}

          {error && (
            <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          {needsKitchen && hasSlots && !scheduleSlot && (
            <p className="mt-3 rounded-md border border-roxa-200 bg-roxa-50 px-3 py-2 text-xs text-roxa-800">
              Escolha um dia e horário acima pra concluir.
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit || submitting}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? needsKitchen
                ? "Agendando…"
                : "Enviando…"
              : needsKitchen
                ? "Agendar pedido"
                : "Confirmar pedido"}
          </button>

          <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500">
            {needsKitchen
              ? "Você agenda a data e o horário; confirmamos pelo WhatsApp e combinamos o pagamento."
              : "Após confirmar, você será redirecionado pro WhatsApp com o pedido pronto pra enviar à Casa Roxa."}
          </p>
        </div>

        <Link
          href="/cardapio"
          className="block text-center text-sm text-slate-500 hover:text-roxa-700"
        >
          ← Voltar ao cardápio
        </Link>
      </aside>

      <OtpLoginDialog
        open={otpOpen}
        onClose={() => setOtpOpen(false)}
        onSuccess={() => {
          setOtpOpen(false);
          loadAuthedCustomer(true);
        }}
      />

      <ConfirmOrderDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={actuallySubmit}
        onEditAddress={() => {
          setConfirmOpen(false);
          // Foca o campo de endereço — usa um pequeno delay pra esperar o modal fechar
          setTimeout(() => {
            const el = document.querySelector<HTMLInputElement>(
              'input[placeholder="Rua das Flores"]',
            );
            el?.focus();
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          }, 100);
        }}
        submitting={submitting}
        items={cart.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          totalPrice: itemUnitPrice(i) * i.quantity,
        }))}
        subtotal={total}
        deliveryFee={deliveryFee}
        couponCode={couponApplied?.code ?? null}
        couponDiscount={couponDiscount}
        couponPending={needsKitchen && !!couponApplied}
        total={finalTotal}
        deliveryMode={deliveryMode}
        address={address}
        addressNumber={addressNumber}
        addressComplement={addressComplement}
        neighborhood={neighborhood}
        reference={reference}
        customerName={customerName}
        customerPhone={customerPhone}
        addressFromCustomer={addressFromCustomer}
      />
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

function PaymentOption({
  id,
  checked,
  onChange,
  title,
  description,
}: {
  id: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  description: string;
}) {
  return (
    <label
      htmlFor={`pay-${id}`}
      className={
        checked
          ? "flex cursor-pointer items-start gap-3 rounded-md border-2 border-roxa-500 bg-roxa-50/50 p-3"
          : "flex cursor-pointer items-start gap-3 rounded-md border border-slate-200 bg-white p-3 hover:border-roxa-200"
      }
    >
      <input
        type="radio"
        id={`pay-${id}`}
        name="paymentMode"
        checked={checked}
        onChange={onChange}
        className="mt-1 h-4 w-4 accent-roxa-700"
      />
      <div className="flex-1">
        <p className={checked ? "text-sm font-semibold text-roxa-900" : "text-sm font-medium text-slate-800"}>
          {title}
        </p>
        <p className="text-xs text-slate-500">{description}</p>
      </div>
    </label>
  );
}
