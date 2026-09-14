"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { trackLead } from "@/lib/analytics-events";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  ShoppingBag,
  UtensilsCrossed,
} from "lucide-react";
import type { ComboOption } from "@/app/(site)/encomenda/combos/page";

type Options = {
  carnes: ComboOption[];
  arroz: ComboOption;
  mandioca: ComboOption;
  farofas: ComboOption[];
  maioneses: ComboOption[];
  pudim: ComboOption;
};

const fmt = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MonteSeuComboClient({
  options,
  leadHours,
  deliveryEnabled,
  pickupEnabled,
  deliveryFee = 0,
}: {
  options: Options;
  leadHours: number;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  deliveryFee?: number;
}) {
  const router = useRouter();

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

  // Escolhas do combo (pré-selecionadas — quem concorda só continua)
  const [carneId, setCarneId] = useState(options.carnes[0]?.id ?? "");
  const [farofaId, setFarofaId] = useState(options.farofas[0]?.id ?? "");
  const [maioneseId, setMaioneseId] = useState(options.maioneses[0]?.id ?? "");
  const [pudim, setPudim] = useState(false);

  // Cliente / entrega
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [requestedFor, setRequestedFor] = useState(defaultDate);
  const [deliveryMode, setDeliveryMode] = useState<"PICKUP" | "DELIVERY">(
    pickupEnabled ? "PICKUP" : "DELIVERY",
  );
  const [address, setAddress] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [addressComplement, setAddressComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [cep, setCep] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);

  const carne = options.carnes.find((c) => c.id === carneId) ?? options.carnes[0];
  const farofa = options.farofas.find((f) => f.id === farofaId) ?? options.farofas[0];
  const maionese =
    options.maioneses.find((m) => m.id === maioneseId) ?? options.maioneses[0];

  const lines = useMemo(() => {
    const l: ComboOption[] = [
      carne,
      options.arroz,
      options.mandioca,
      farofa,
      maionese,
    ];
    if (pudim) l.push(options.pudim);
    return l.filter(Boolean);
  }, [carne, farofa, maionese, pudim, options]);

  const subtotalCents = lines.reduce((acc, o) => acc + o.priceCents, 0);
  const isDelivery = deliveryMode === "DELIVERY";
  const totalCents = subtotalCents + (isDelivery ? Math.round(deliveryFee * 100) : 0);

  const canSubmit =
    !!carne &&
    !!farofa &&
    !!maionese &&
    customerName.trim().length > 0 &&
    customerPhone.trim().length > 0 &&
    !!requestedFor &&
    (!isDelivery ||
      (address.trim().length > 0 &&
        neighborhood.trim().length > 0 &&
        cep.replace(/\D/g, "").length === 8));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setError(null);
    setSubmitting(true);

    const composicao = [
      `Carne: ${carne.name}`,
      options.arroz.name,
      options.mandioca.name,
      `Farofa: ${farofa.name}`,
      `Maionese: ${maionese.name}`,
      pudim ? "Pudim" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const fullNotes = `[Monte seu Combo] ${composicao}${notes.trim() ? ` — ${notes.trim()}` : ""}`;

    const sig = JSON.stringify({
      lines: lines.map((o) => o.id),
      name: customerName,
      phone: customerPhone,
      requestedFor,
      mode: deliveryMode,
    });
    if (!submissionRef.current || submissionRef.current.sig !== sig) {
      submissionRef.current = {
        sig,
        key:
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
    }

    try {
      const res = await fetch("/api/public/order-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerPhone,
          submissionId: submissionRef.current.key,
          requestedFor,
          kind: "SEMANAL",
          deliveryMode,
          cep: isDelivery ? cep : undefined,
          address: isDelivery ? address : undefined,
          addressNumber: isDelivery ? addressNumber : undefined,
          addressComplement: isDelivery ? addressComplement : undefined,
          neighborhood: isDelivery ? neighborhood : undefined,
          reference: isDelivery ? reference : undefined,
          notes: fullNotes,
          items: lines.map((o) => ({
            productId: o.id,
            comboId: null,
            quantity: 1,
          })),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Erro ao enviar o combo.");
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
        {/* Carne */}
        <Section title="1. Escolha a carne">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.carnes.map((c) => (
              <OptionRadio
                key={c.id}
                name="carne"
                checked={carneId === c.id}
                onChange={() => setCarneId(c.id)}
                label={c.name}
                price={c.priceCents}
              />
            ))}
          </div>
        </Section>

        {/* Acompanhamentos */}
        <Section title="2. Acompanhamentos">
          <div className="rounded-md border border-roxa-100 bg-roxa-50/40 px-3 py-2 text-sm text-slate-700">
            Inclusos: <strong>{options.arroz.name}</strong> ·{" "}
            <strong>{options.mandioca.name}</strong>
          </div>
          <p className="mt-3 mb-1 text-xs font-medium text-slate-600">Farofa</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.farofas.map((f) => (
              <OptionRadio
                key={f.id}
                name="farofa"
                checked={farofaId === f.id}
                onChange={() => setFarofaId(f.id)}
                label={f.name}
                price={f.priceCents}
              />
            ))}
          </div>
          <p className="mt-3 mb-1 text-xs font-medium text-slate-600">Maionese</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.maioneses.map((m) => (
              <OptionRadio
                key={m.id}
                name="maionese"
                checked={maioneseId === m.id}
                onChange={() => setMaioneseId(m.id)}
                label={m.name}
                price={m.priceCents}
              />
            ))}
          </div>
        </Section>

        {/* Sobremesa */}
        <Section title="3. Sobremesa (opcional)">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3 hover:border-roxa-300">
            <span className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pudim}
                onChange={(e) => setPudim(e.currentTarget.checked)}
                className="h-4 w-4 accent-roxa-700"
              />
              Adicionar {options.pudim.name}
            </span>
            <span className="text-sm font-semibold text-roxa-700">
              + {fmt(options.pudim.priceCents)}
            </span>
          </label>
        </Section>

        {/* Dados */}
        <Section title="4. Seus dados">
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
                placeholder="(14) 99999-9999"
              />
            </Field>
          </div>
        </Section>

        {/* Quando e como */}
        <Section title="5. Quando e como">
          <Field
            label="Data e hora desejada"
            required
            hint={`Pedido com pelo menos ${leadHours}h de antecedência.`}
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
          <div className="mt-3 flex flex-wrap gap-3">
            {pickupEnabled && (
              <ModeButton
                label="🛍 Retirar no local"
                active={deliveryMode === "PICKUP"}
                onClick={() => setDeliveryMode("PICKUP")}
              />
            )}
            {deliveryEnabled && (
              <ModeButton
                label="🛵 Entrega em Jaú"
                active={isDelivery}
                onClick={() => setDeliveryMode("DELIVERY")}
              />
            )}
          </div>
          {isDelivery && (
            <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
              <p className="text-sm font-medium text-slate-700">
                Endereço de entrega (Jaú)
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="CEP" required>
                  <input
                    type="text"
                    inputMode="numeric"
                    required={isDelivery}
                    value={cep}
                    onChange={(e) => setCep(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="17200-000"
                  />
                </Field>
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
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="Número">
                  <input
                    type="text"
                    value={addressNumber}
                    onChange={(e) => setAddressNumber(e.currentTarget.value)}
                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                    placeholder="123"
                  />
                </Field>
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
          <div className="mt-3">
            <Field label="Observações" hint="Ocasião, restrições, troca de item, etc.">
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.currentTarget.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
              />
            </Field>
          </div>
        </Section>
      </div>

      {/* Resumo */}
      <aside className="lg:sticky lg:top-20 lg:self-start space-y-4">
        <div className="rounded-xl border-2 border-roxa-200 bg-white p-5 shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
            <UtensilsCrossed className="h-3 w-3" />
            Seu combo
          </div>
          <ul className="mt-4 space-y-1.5">
            {lines.map((o, i) => (
              <li key={`${o.id}-${i}`} className="flex justify-between gap-2 text-sm">
                <span className="text-slate-700">{o.name}</span>
                <span className="tabular-nums text-slate-900">{fmt(o.priceCents)}</span>
              </li>
            ))}
          </ul>
          {isDelivery && deliveryFee > 0 && (
            <div className="mt-3 flex justify-between text-sm text-slate-600">
              <span>Taxa de entrega (Jaú)</span>
              <span className="tabular-nums">{fmt(Math.round(deliveryFee * 100))}</span>
            </div>
          )}
          <div className="mt-4 flex justify-between border-t border-slate-200 pt-3 text-base font-semibold text-slate-900">
            <span>Total</span>
            <span className="tabular-nums">{fmt(totalCents)}</span>
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <p>
              Sua encomenda fica <strong>pendente</strong> até a Casa Roxa
              confirmar pelo WhatsApp. Pagamento combinado na retirada/entrega.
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm">
      <h2 className="mb-3 font-serif text-lg font-semibold text-roxa-900">{title}</h2>
      {children}
    </section>
  );
}

function OptionRadio({
  name,
  checked,
  onChange,
  label,
  price,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  price: number;
}) {
  return (
    <label
      className={
        checked
          ? "flex cursor-pointer items-center justify-between gap-2 rounded-md border-2 border-roxa-600 bg-roxa-50/60 p-3"
          : "flex cursor-pointer items-center justify-between gap-2 rounded-md border border-slate-200 bg-white p-3 hover:border-roxa-300"
      }
    >
      <span className="flex items-center gap-2 text-sm text-slate-800">
        <input
          type="radio"
          name={name}
          checked={checked}
          onChange={onChange}
          className="h-4 w-4 accent-roxa-700"
        />
        {label}
      </span>
      <span className="text-sm font-semibold text-roxa-700">{fmt(price)}</span>
    </label>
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
