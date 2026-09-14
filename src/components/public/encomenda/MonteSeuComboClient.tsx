"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { trackLead } from "@/lib/analytics-events";
import {
  ArrowLeft,
  Check,
  Clock,
  ShoppingBag,
  Star,
  AlertTriangle,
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

// Passos do funil guiado (uma decisão por tela).
const STEPS = [
  "carne",
  "arroz",
  "mandioca",
  "farofa",
  "maionese",
  "sobremesa",
  "revisao",
  "dados",
] as const;
type Step = (typeof STEPS)[number];
const STEP_TITLE: Record<Step, string> = {
  carne: "Qual a carne do seu combo?",
  arroz: "Arroz",
  mandioca: "Mandioca",
  farofa: "Quanto de farofa?",
  maionese: "Quanto de maionese?",
  sobremesa: "Quer uma sobremesa?",
  revisao: "Confira seu combo",
  dados: "Quase lá — seus dados",
};
// Só os passos de montagem entram na barra de progresso "Etapa X de 6".
const BUILD_STEPS: Step[] = [
  "carne",
  "arroz",
  "mandioca",
  "farofa",
  "maionese",
  "sobremesa",
];

const MAIS_PEDIDO = "Costela 1kg";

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

  const [stepIdx, setStepIdx] = useState(0);
  const step = STEPS[stepIdx];

  // Pré-seleções (quem concorda só toca Continuar).
  const [carneId, setCarneId] = useState(
    options.carnes.find((c) => c.name === MAIS_PEDIDO)?.id ??
      options.carnes[0]?.id ??
      "",
  );
  const [farofaId, setFarofaId] = useState(options.farofas[0]?.id ?? "");
  const [maioneseId, setMaioneseId] = useState(options.maioneses[0]?.id ?? "");
  const [pudim, setPudim] = useState(false);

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
    const l: ComboOption[] = [carne, options.arroz, options.mandioca, farofa, maionese];
    if (pudim) l.push(options.pudim);
    return l.filter(Boolean);
  }, [carne, farofa, maionese, pudim, options]);

  const subtotalCents = lines.reduce((acc, o) => acc + o.priceCents, 0);
  const isDelivery = deliveryMode === "DELIVERY";
  const totalCents = subtotalCents + (isDelivery ? Math.round(deliveryFee * 100) : 0);

  const deliveryOk =
    !isDelivery ||
    (address.trim().length > 0 &&
      neighborhood.trim().length > 0 &&
      cep.replace(/\D/g, "").length === 8);
  const dadosOk =
    customerName.trim().length > 0 &&
    customerPhone.trim().length > 0 &&
    !!requestedFor &&
    deliveryOk;

  function goNext() {
    setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
  }
  function goBack() {
    setStepIdx((i) => Math.max(0, i - 1));
  }
  function jumpTo(s: Step) {
    setStepIdx(STEPS.indexOf(s));
  }

  async function handleSubmit() {
    if (!dadosOk || submitting) return;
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
          items: lines.map((o) => ({ productId: o.id, comboId: null, quantity: 1 })),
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

  const buildIdx = BUILD_STEPS.indexOf(step as Step);
  const showProgress = buildIdx >= 0;

  return (
    <div className="mx-auto max-w-2xl">
      {/* Topo: voltar + progresso */}
      <div className="mb-4 flex items-center gap-3">
        {stepIdx > 0 ? (
          <button
            type="button"
            onClick={goBack}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-roxa-200 bg-white text-roxa-800 hover:bg-roxa-50"
            aria-label="Voltar"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        ) : (
          <Link
            href="/cardapio"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-roxa-200 bg-white text-roxa-800 hover:bg-roxa-50"
            aria-label="Voltar ao cardápio"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
        )}
        <span className="text-sm font-semibold text-slate-500">Monte seu Combo</span>
      </div>

      {showProgress && (
        <div className="mb-5">
          <p className="mb-1.5 text-xs font-semibold text-slate-500">
            Etapa {buildIdx + 1} de {BUILD_STEPS.length}
          </p>
          <div className="flex gap-1.5" role="group" aria-label="Progresso">
            {BUILD_STEPS.map((s, i) => (
              <button
                key={s}
                type="button"
                onClick={() => i < buildIdx && jumpTo(s)}
                disabled={i > buildIdx}
                className={`h-2 flex-1 rounded-full ${
                  i < buildIdx
                    ? "cursor-pointer bg-roxa-600"
                    : i === buildIdx
                      ? "bg-roxa-800"
                      : "bg-roxa-100"
                }`}
                aria-label={i < buildIdx ? `Voltar à etapa ${i + 1}` : undefined}
              />
            ))}
          </div>
        </div>
      )}

      <h1 className="mb-1 font-serif text-2xl font-bold text-roxa-900">
        {STEP_TITLE[step]}
      </h1>

      {/* Corpo por etapa */}
      <div className="mt-4 space-y-3 pb-28">
        {step === "carne" && (
          <>
            <p className="mb-2 text-sm text-slate-600">
              Quanto maior a peça, mais gente serve. Deixamos o mais pedido marcado.
            </p>
            {options.carnes.map((c) => (
              <OptionCard
                key={c.id}
                checked={carneId === c.id}
                onClick={() => setCarneId(c.id)}
                title={c.name}
                price={c.priceCents}
                badge={c.name === MAIS_PEDIDO ? "Mais pedido" : undefined}
              />
            ))}
          </>
        )}

        {step === "arroz" && (
          <IncludedCard
            title={options.arroz.name}
            price={options.arroz.priceCents}
            note="Já vem no seu combo."
          />
        )}
        {step === "mandioca" && (
          <IncludedCard
            title={options.mandioca.name}
            price={options.mandioca.priceCents}
            note="Já vem no seu combo."
          />
        )}

        {step === "farofa" && (
          <>
            <p className="mb-2 text-sm text-slate-600">Deixamos a sugestão marcada.</p>
            {options.farofas.map((f, i) => (
              <OptionCard
                key={f.id}
                checked={farofaId === f.id}
                onClick={() => setFarofaId(f.id)}
                title={f.name}
                price={f.priceCents}
                badge={i === 0 ? "Sugerido" : undefined}
              />
            ))}
          </>
        )}

        {step === "maionese" && (
          <>
            <p className="mb-2 text-sm text-slate-600">Deixamos a sugestão marcada.</p>
            {options.maioneses.map((m, i) => (
              <OptionCard
                key={m.id}
                checked={maioneseId === m.id}
                onClick={() => setMaioneseId(m.id)}
                title={m.name}
                price={m.priceCents}
                badge={i === 0 ? "Sugerido" : undefined}
              />
            ))}
          </>
        )}

        {step === "sobremesa" && (
          <>
            <p className="mb-2 text-sm text-slate-600">Opcional — pode pular.</p>
            <OptionCard
              checked={pudim}
              onClick={() => setPudim(true)}
              title={`Adicionar ${options.pudim.name}`}
              price={options.pudim.priceCents}
              pricePrefix="+ "
            />
            <OptionCard
              checked={!pudim}
              onClick={() => setPudim(false)}
              title="Sem sobremesa"
            />
          </>
        )}

        {step === "revisao" && (
          <>
            <p className="mb-2 text-sm text-slate-600">
              Toque em “Alterar” pra ajustar algo.
            </p>
            <ReviewRow label="Carne" value={carne.name} price={carne.priceCents} onEdit={() => jumpTo("carne")} />
            <ReviewRow label="Arroz" value={options.arroz.name} price={options.arroz.priceCents} />
            <ReviewRow label="Mandioca" value={options.mandioca.name} price={options.mandioca.priceCents} />
            <ReviewRow label="Farofa" value={farofa.name} price={farofa.priceCents} onEdit={() => jumpTo("farofa")} />
            <ReviewRow label="Maionese" value={maionese.name} price={maionese.priceCents} onEdit={() => jumpTo("maionese")} />
            {pudim && (
              <ReviewRow label="Sobremesa" value={options.pudim.name} price={options.pudim.priceCents} onEdit={() => jumpTo("sobremesa")} />
            )}
            <div className="mt-4 flex items-center justify-between rounded-xl border-2 border-roxa-200 bg-white px-4 py-3">
              <span className="font-semibold text-slate-700">Total</span>
              <span className="font-serif text-2xl font-bold text-roxa-900">
                {fmt(subtotalCents)}
              </span>
            </div>
          </>
        )}

        {step === "dados" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Nome completo" required>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.currentTarget.value)}
                  className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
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
                  className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
                  placeholder="(14) 99999-9999"
                />
              </Field>
            </div>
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
                className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
              />
            </Field>
            <div className="flex flex-wrap gap-3">
              {pickupEnabled && (
                <ModeButton label="🛍 Retirar no local" active={!isDelivery} onClick={() => setDeliveryMode("PICKUP")} />
              )}
              {deliveryEnabled && (
                <ModeButton label="🛵 Entrega em Jaú" active={isDelivery} onClick={() => setDeliveryMode("DELIVERY")} />
              )}
            </div>
            {isDelivery && (
              <div className="space-y-3 rounded-lg border border-roxa-100 bg-roxa-50/40 p-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <Field label="CEP" required>
                    <input type="text" inputMode="numeric" required value={cep} onChange={(e) => setCep(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="17200-000" />
                  </Field>
                  <Field label="Endereço (rua)" required className="md:col-span-2">
                    <input type="text" required value={address} onChange={(e) => setAddress(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="Rua das Flores" />
                  </Field>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <Field label="Número">
                    <input type="text" value={addressNumber} onChange={(e) => setAddressNumber(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="123" />
                  </Field>
                  <Field label="Bairro" required>
                    <input type="text" required value={neighborhood} onChange={(e) => setNeighborhood(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="Centro" />
                  </Field>
                  <Field label="Complemento">
                    <input type="text" value={addressComplement} onChange={(e) => setAddressComplement(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="Apto 12" />
                  </Field>
                </div>
                <Field label="Ponto de referência">
                  <input type="text" value={reference} onChange={(e) => setReference(e.currentTarget.value)} className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" placeholder="Próximo à praça" />
                </Field>
              </div>
            )}
            <Field label="Observações" hint="Ocasião, restrições, troca de item, etc.">
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500" />
            </Field>
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <p>Sua encomenda fica <strong>pendente</strong> até a Casa Roxa confirmar pelo WhatsApp. Pagamento combinado na retirada/entrega.</p>
            </div>
            {error && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
            )}
          </div>
        )}
      </div>

      {/* Rodapé fixo: total + continuar/enviar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-roxa-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-4 px-4 py-3">
          <div className="flex-1">
            <p className="text-[11px] text-slate-500">
              {step === "dados" && isDelivery ? "Total (com entrega)" : "Total do combo"}
            </p>
            <p className="font-serif text-2xl font-bold text-roxa-900 tabular-nums">
              {fmt(step === "dados" ? totalCents : subtotalCents)}
            </p>
          </div>
          {step === "dados" ? (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!dadosOk || submitting}
              className="inline-flex min-w-[160px] items-center justify-center gap-2 rounded-lg bg-green-600 px-5 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ShoppingBag className="h-4 w-4" />
              {submitting ? "Enviando…" : "Enviar encomenda"}
            </button>
          ) : (
            <button
              type="button"
              onClick={goNext}
              className="inline-flex min-w-[160px] items-center justify-center rounded-lg bg-roxa-700 px-5 py-3 text-sm font-semibold text-white hover:bg-roxa-800"
            >
              {step === "revisao" ? "Ir para os dados" : "Continuar"}
            </button>
          )}
        </div>
        {step === "dados" && (
          <p className="pb-2 text-center text-[11px] text-slate-500">
            <Clock className="mr-1 inline h-3 w-3" /> Resposta em algumas horas pelo WhatsApp.
          </p>
        )}
      </div>
    </div>
  );
}

function OptionCard({
  checked,
  onClick,
  title,
  price,
  badge,
  pricePrefix = "",
}: {
  checked: boolean;
  onClick: () => void;
  title: string;
  price?: number;
  badge?: string;
  pricePrefix?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-xl border bg-white p-4 text-left transition ${
        checked ? "border-2 border-roxa-600 bg-roxa-50/40" : "border-slate-200 hover:border-roxa-300"
      }`}
    >
      <div className="min-w-0 flex-1">
        {badge && (
          <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
            <Star className="h-3 w-3 fill-amber-500 text-amber-500" /> {badge}
          </span>
        )}
        <p className="font-semibold text-slate-900">{title}</p>
        {typeof price === "number" && (
          <p className="mt-0.5 font-semibold text-roxa-700">
            {pricePrefix}
            {fmt(price)}
          </p>
        )}
      </div>
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${
          checked ? "border-roxa-600 bg-roxa-600 text-white" : "border-slate-300 text-transparent"
        }`}
      >
        <Check className="h-4 w-4" />
      </span>
    </button>
  );
}

function IncludedCard({
  title,
  price,
  note,
}: {
  title: string;
  price: number;
  note: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border-2 border-roxa-600 bg-roxa-50/40 p-4">
      <div className="min-w-0 flex-1">
        <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-roxa-100 px-2 py-0.5 text-[11px] font-bold text-roxa-700">
          Incluso
        </span>
        <p className="font-semibold text-slate-900">{title}</p>
        <p className="mt-0.5 text-xs text-slate-600">{note}</p>
      </div>
      <span className="font-semibold text-roxa-700">{fmt(price)}</span>
    </div>
  );
}

function ReviewRow({
  label,
  value,
  price,
  onEdit,
}: {
  label: string;
  value: string;
  price: number;
  onEdit?: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] uppercase tracking-wide text-slate-400">{label}</p>
        <p className="font-medium text-slate-900">{value}</p>
      </div>
      <span className="font-semibold text-roxa-700 tabular-nums">{fmt(price)}</span>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          className="rounded-md border border-roxa-200 px-3 py-1.5 text-xs font-semibold text-roxa-700 hover:bg-roxa-50"
        >
          Alterar
        </button>
      )}
    </div>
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
