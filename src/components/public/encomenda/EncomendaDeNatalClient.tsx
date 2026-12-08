"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, ShoppingBag } from "lucide-react";
import { DELIVERY_AREA_LABEL, isDeliverableCep, normalizeCep } from "@/lib/delivery-area";
import { trackLead } from "@/lib/analytics-events";

export type ItemDeNatal = {
  produtoId: string;
  rotulo: string;
  nome: string;
  precoCentavos: number;
  porQuilo: boolean;
};

export type SecaoDeNatal = {
  chave: string;
  titulo: string;
  nota: string | null;
  prazoAte: string;
  itens: ItemDeNatal[];
};

export type DiaDeRetirada = {
  dia: string;
  rotulo: string;
  /** Instantes já prontos, calculados no servidor (sem fuso do aparelho na conta). */
  horarios: Array<{ rotulo: string; iso: string }>;
};

const brl = (centavos: number) =>
  (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** 2,5 -> "2,5 kg" · 3 -> "3" */
const legivel = (q: number, porQuilo: boolean) =>
  porQuilo ? `${q.toString().replace(".", ",")} kg` : String(q);

/**
 * Encomenda de Natal.
 *
 * Duas formas de quantidade, porque o panfleto tem duas: item por QUILO (o cliente digita
 * 2,5) e item por PEÇA (travessa, pudim, torta doce — conta de um em um). Misturar as duas
 * numa só caixa é o que faz alguém encomendar 7 quilos de rocambole achando que pediu 7.
 */
export function EncomendaDeNatalClient({
  secoes,
  dias,
}: {
  secoes: SecaoDeNatal[];
  dias: DiaDeRetirada[];
}) {
  const router = useRouter();
  const [qtd, setQtd] = useState<Record<string, number>>({});
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [diaEscolhido, setDiaEscolhido] = useState(dias[0]?.dia ?? "");
  const [horarioIso, setHorarioIso] = useState(dias[0]?.horarios[0]?.iso ?? "");
  const [modo, setModo] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [cep, setCep] = useState("");
  const [endereco, setEndereco] = useState("");
  const [numero, setNumero] = useState("");
  const [complemento, setComplemento] = useState("");
  const [bairro, setBairro] = useState("");
  const [observacao, setObservacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);

  const porId = useMemo(() => {
    const m = new Map<string, ItemDeNatal>();
    for (const s of secoes) for (const i of s.itens) m.set(i.produtoId, i);
    return m;
  }, [secoes]);

  const carrinho = useMemo(
    () =>
      Object.entries(qtd)
        .filter(([, q]) => q > 0)
        .map(([id, q]) => ({ item: porId.get(id)!, quantidade: q }))
        .filter((l) => l.item),
    [qtd, porId],
  );

  const total = carrinho.reduce(
    (acc, l) => acc + Math.round(l.item.precoCentavos * l.quantidade),
    0,
  );

  const diaAtual = dias.find((d) => d.dia === diaEscolhido) ?? dias[0];
  const entrega = modo === "DELIVERY";
  const cepOk = !entrega || isDeliverableCep(cep);

  function escolheDia(dia: string) {
    setDiaEscolhido(dia);
    const d = dias.find((x) => x.dia === dia);
    setHorarioIso(d?.horarios[0]?.iso ?? "");
  }

  function mudaPeca(item: ItemDeNatal, delta: number) {
    setQtd((s) => {
      const atual = s[item.produtoId] ?? 0;
      const novo = Math.max(0, Math.min(50, atual + delta));
      return { ...s, [item.produtoId]: novo };
    });
  }

  function mudaQuilo(item: ItemDeNatal, texto: string) {
    const n = Number(texto.replace(",", "."));
    setQtd((s) => ({
      ...s,
      [item.produtoId]: Number.isFinite(n) && n > 0 ? Math.min(50, n) : 0,
    }));
  }

  const podeEnviar =
    carrinho.length > 0 &&
    nome.trim().length > 1 &&
    telefone.trim().length >= 10 &&
    !!horarioIso &&
    cepOk &&
    (!entrega || (endereco.trim() && bairro.trim()));

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!podeEnviar || enviando) return;
    setErro(null);
    setEnviando(true);

    // Idempotência: a mesma tentativa reenviada não cria encomenda em dobro.
    const sig = JSON.stringify({
      c: carrinho.map((l) => [l.item.produtoId, l.quantidade]),
      nome,
      telefone,
      horarioIso,
      modo,
      cep: entrega ? normalizeCep(cep) : null,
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
          customerName: nome,
          customerPhone: telefone,
          submissionId: submissionRef.current.key,
          requestedFor: horarioIso,
          kind: "SEMANAL",
          deliveryMode: modo,
          cep: entrega ? normalizeCep(cep) : undefined,
          address: entrega ? endereco : undefined,
          addressNumber: entrega ? numero : undefined,
          addressComplement: entrega ? complemento : undefined,
          neighborhood: entrega ? bairro : undefined,
          notes: ["Encomenda de Natal", observacao.trim()].filter(Boolean).join(" — "),
          items: carrinho.map((l) => ({
            productId: l.item.produtoId,
            comboId: null,
            quantity: l.quantidade,
          })),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setErro(data.error ?? "Não deu para enviar a encomenda.");
        setEnviando(false);
        return;
      }
      trackLead("encomenda", total / 100, data.id);
      router.push(`/encomenda/${data.id}`);
    } catch {
      setErro("Falha de conexão. Tente de novo.");
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        {secoes.map((secao) => (
          <section
            key={secao.chave}
            className="overflow-hidden rounded-xl border border-neutral-200 bg-white"
          >
            <header className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-bold text-roxa-900">{secao.titulo}</h2>
                <span className="text-xs font-semibold text-neutral-500">
                  encomende até {secao.prazoAte}
                </span>
              </div>
              {secao.nota && (
                <p className="mt-0.5 text-xs text-neutral-600">{secao.nota}</p>
              )}
            </header>
            <ul className="divide-y divide-neutral-100">
              {secao.itens.map((item) => {
                const q = qtd[item.produtoId] ?? 0;
                return (
                  <li
                    key={item.produtoId}
                    className="flex flex-wrap items-center gap-3 px-4 py-3"
                  >
                    <div className="min-w-[10rem] flex-1">
                      <p className="text-sm font-semibold text-neutral-900">
                        {item.rotulo}
                      </p>
                      <p className="text-xs text-neutral-600">
                        {brl(item.precoCentavos)}
                        {item.porQuilo ? " por kg" : " cada"}
                      </p>
                    </div>

                    {item.porQuilo ? (
                      <label className="flex items-center gap-2">
                        <span className="sr-only">Quilos de {item.rotulo}</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={50}
                          step={0.1}
                          value={q === 0 ? "" : q}
                          onChange={(e) => mudaQuilo(item, e.target.value)}
                          placeholder="0"
                          className="h-9 w-20 rounded-md border border-neutral-300 px-2 text-right text-sm"
                        />
                        <span className="text-sm font-semibold text-neutral-700">kg</span>
                      </label>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => mudaPeca(item, -1)}
                          disabled={q === 0}
                          aria-label={`Menos um ${item.rotulo}`}
                          className="grid h-9 w-9 place-items-center rounded-md border border-neutral-300 text-neutral-700 disabled:opacity-40"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-8 text-center text-sm font-bold">{q}</span>
                        <button
                          type="button"
                          onClick={() => mudaPeca(item, 1)}
                          aria-label={`Mais um ${item.rotulo}`}
                          className="grid h-9 w-9 place-items-center rounded-md border border-roxa-300 bg-roxa-50 text-roxa-800"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    )}

                    <div className="w-24 text-right text-sm font-bold text-neutral-900">
                      {q > 0 ? brl(Math.round(item.precoCentavos * q)) : ""}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <div className="space-y-3 rounded-xl border-2 border-roxa-200 bg-white p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-roxa-900">
            <ShoppingBag className="h-4 w-4" /> Sua encomenda
          </h2>

          {carrinho.length === 0 ? (
            <p className="text-sm text-neutral-600">
              Escolha os itens ao lado — os quilos ou a quantidade.
            </p>
          ) : (
            <ul className="space-y-1 text-sm">
              {carrinho.map((l) => (
                <li key={l.item.produtoId} className="flex justify-between gap-2">
                  <span className="text-neutral-700">
                    {legivel(l.quantidade, l.item.porQuilo)} · {l.item.rotulo}
                  </span>
                  <span className="whitespace-nowrap font-semibold">
                    {brl(Math.round(l.item.precoCentavos * l.quantidade))}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex justify-between border-t border-neutral-200 pt-2 text-base font-black text-roxa-900">
            <span>Total</span>
            <span>{brl(total)}</span>
          </div>
          {carrinho.some((l) => l.item.porQuilo) && (
            <p className="text-xs text-neutral-600">
              Itens por quilo são pesados na hora de embalar — o valor final pode variar
              um pouco para cima ou para baixo.
            </p>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
          <Campo label="Seu nome">
            <input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              required
              className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
            />
          </Campo>
          <Campo label="WhatsApp">
            <input
              value={telefone}
              onChange={(e) => setTelefone(e.target.value)}
              inputMode="tel"
              placeholder="(14) 9 9999-9999"
              required
              className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
            />
          </Campo>

          <Campo label="Dia em que vai buscar">
            <select
              value={diaEscolhido}
              onChange={(e) => escolheDia(e.target.value)}
              className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
            >
              {dias.map((d) => (
                <option key={d.dia} value={d.dia}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Horário de preferência">
            <select
              value={horarioIso}
              onChange={(e) => setHorarioIso(e.target.value)}
              className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
            >
              {(diaAtual?.horarios ?? []).map((h) => (
                <option key={h.iso} value={h.iso}>
                  {h.rotulo}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-neutral-500">
              É preferência, não horário fechado — confirmamos com você no WhatsApp.
            </p>
          </Campo>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setModo("PICKUP")}
              className={
                modo === "PICKUP"
                  ? "h-9 rounded-md border-2 border-roxa-600 bg-roxa-50 text-sm font-bold text-roxa-800"
                  : "h-9 rounded-md border border-neutral-300 text-sm text-neutral-700"
              }
            >
              Retirar na loja
            </button>
            <button
              type="button"
              onClick={() => setModo("DELIVERY")}
              className={
                modo === "DELIVERY"
                  ? "h-9 rounded-md border-2 border-roxa-600 bg-roxa-50 text-sm font-bold text-roxa-800"
                  : "h-9 rounded-md border border-neutral-300 text-sm text-neutral-700"
              }
            >
              Receber em casa
            </button>
          </div>

          {entrega && (
            <div className="space-y-2 rounded-lg bg-neutral-50 p-3">
              <Campo label="CEP">
                <input
                  value={cep}
                  onChange={(e) => setCep(e.target.value)}
                  inputMode="numeric"
                  placeholder="17200-000"
                  className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
                />
                {cep.length > 0 && !cepOk && (
                  <p className="mt-1 text-xs font-semibold text-red-700">
                    Entregamos só em {DELIVERY_AREA_LABEL}. Dá para retirar na loja.
                  </p>
                )}
              </Campo>
              <Campo label="Rua">
                <input
                  value={endereco}
                  onChange={(e) => setEndereco(e.target.value)}
                  className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
                />
              </Campo>
              <div className="grid grid-cols-2 gap-2">
                <Campo label="Número">
                  <input
                    value={numero}
                    onChange={(e) => setNumero(e.target.value)}
                    className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
                  />
                </Campo>
                <Campo label="Complemento">
                  <input
                    value={complemento}
                    onChange={(e) => setComplemento(e.target.value)}
                    className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
                  />
                </Campo>
              </div>
              <Campo label="Bairro">
                <input
                  value={bairro}
                  onChange={(e) => setBairro(e.target.value)}
                  className="h-9 w-full rounded-md border border-neutral-300 px-2 text-sm"
                />
              </Campo>
            </div>
          )}

          <Campo label="Alguma observação? (opcional)">
            <textarea
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              rows={2}
              className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </Campo>

          {erro && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
              {erro}
            </p>
          )}

          <button
            type="submit"
            disabled={!podeEnviar || enviando}
            className="h-11 w-full rounded-md bg-roxa-700 text-sm font-bold text-white disabled:opacity-50"
          >
            {enviando ? "Enviando…" : "Enviar encomenda"}
          </button>
          <p className="text-center text-xs text-neutral-500">
            A encomenda vai para a nossa fila e a gente confirma com você. Nada é cobrado
            agora.
          </p>
        </div>
      </aside>
    </form>
  );
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-neutral-600">
        {label}
      </span>
      {children}
    </label>
  );
}
