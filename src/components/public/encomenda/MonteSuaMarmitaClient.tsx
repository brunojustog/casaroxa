"use client";

/*
 * Monte a sua Marmita — mesmo motor e visual do Monte seu Combo (monte-ui + MonteSeuCombo.module.css).
 * Telas: mistura → arroz → maionese → mandioca → farofa (Quero / Sem) → revisão (+ quantidade) →
 * marmita montada (bebidas) → dia/horário → dados + envio.
 * Preço FECHADO por marmita: tirar acompanhamento não muda o preço; o "sem X" vai na observação
 * (sai na comanda da cozinha). Vira ENCOMENDA pra aprovação. Estado em localStorage (sem dados pessoais).
 */

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { trackLead } from "@/lib/analytics-events";
import { formatCep, isDeliverableCep, normalizeCep } from "@/lib/delivery-area";
import type { LadoKey, MarmitaData, MarmitaMistura } from "@/app/(site)/encomenda/marmitas/page";
import { c, fmt, ICON, Lista, Svg, Tile, TotalVal } from "./monte-ui";

type Etapa = "mistura" | LadoKey | "revisao" | "adicionada" | "data" | "dados";
const ETAPAS: Etapa[] = ["mistura", "arroz", "maionese", "mandioca", "farofa", "revisao", "adicionada", "data", "dados"];
const PASSOS: Array<"mistura" | LadoKey> = ["mistura", "arroz", "maionese", "mandioca", "farofa"];
const TOTAL_ETAPAS = 6; // 5 escolhas + revisão
const IDX: Record<Etapa, number> = {
  mistura: 1, arroz: 2, maionese: 3, mandioca: 4, farofa: 5, revisao: 6, adicionada: 6, data: 6, dados: 6,
};
const PERGUNTA: Record<LadoKey, string> = {
  arroz: "Quer arroz?",
  maionese: "Quer maionese?",
  mandioca: "Quer mandioca com bacon?",
  farofa: "Quer farofa?",
};

type Draft = {
  misturaId: string;
  /** true = cliente escolheu "Sem X". Ausente = quer (padrão). */
  sem: Partial<Record<LadoKey, boolean>>;
  qtd: number;
  /** Maior etapa alcançada (o resumo parcial só lista até aqui). */
  reached: number;
};
type Salvo = {
  v: 1;
  atual: Draft | null;
  marmitas: Draft[];
  bebidas: Record<string, number>;
  dayId: string | null;
  slot: string | null;
};
const KEY = "casaroxa_monte_marmita_v1";
const VAZIO: Salvo = { v: 1, atual: null, marmitas: [], bebidas: {}, dayId: null, slot: null };

export function MonteSuaMarmitaClient({ data }: { data: MarmitaData }) {
  const router = useRouter();
  const sp = useSearchParams();
  const etapaUrl = sp.get("etapa") as Etapa | null;
  const etapa: Etapa = etapaUrl && ETAPAS.includes(etapaUrl) ? etapaUrl : "mistura";
  const editando = sp.get("edit") === "1";

  const [hyd, setHyd] = useState(false);
  const [st, setSt] = useState<Salvo>(VAZIO);

  // Dados do cliente — só em memória.
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [deliveryMode, setDeliveryMode] = useState<"PICKUP" | "DELIVERY">(data.pickupEnabled ? "PICKUP" : "DELIVERY");
  const [cep, setCep] = useState("");
  const [rua, setRua] = useState("");
  const [numero, setNumero] = useState("");
  const [bairro, setBairro] = useState("");
  const [complemento, setComplemento] = useState("");
  const [referencia, setReferencia] = useState("");
  const [obs, setObs] = useState("");
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);

  const misturaDe = (d: Draft): MarmitaMistura | undefined => data.misturas.find((m) => m.id === d.misturaId);
  const padrao = (): Draft => {
    const disp = data.misturas.filter((m) => m.available);
    const id = (disp.find((m) => m.popular) ?? disp[0])?.id ?? "";
    return { misturaId: id, sem: {}, qtd: 1, reached: 1 };
  };
  const composicao = (d: Draft) => {
    const sem = data.lados.filter((l) => d.sem[l.key]).map((l) => `sem ${l.nome.toLowerCase()}`);
    return sem.length ? sem.join(", ") : "completa";
  };

  /* ---------- persistência ---------- */
  useEffect(() => {
    let salvo: Salvo = VAZIO;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const p = JSON.parse(raw) as Salvo;
        if (p && p.v === 1) salvo = { ...VAZIO, ...p };
      }
    } catch {
      /* sem storage */
    }
    const valido = (d: Draft | null) => !!d && data.misturas.some((m) => m.id === d.misturaId && m.available);
    const bebidas: Record<string, number> = {};
    for (const [k, q] of Object.entries(salvo.bebidas ?? {})) {
      if (data.bebidas.some((b) => b.key === k) && q > 0) bebidas[k] = Math.min(20, Math.floor(q));
    }
    setSt({
      ...salvo,
      atual: valido(salvo.atual) ? salvo.atual : null,
      marmitas: (salvo.marmitas ?? []).filter(valido),
      bebidas,
    });
    setHyd(true);
  }, [data]);

  useEffect(() => {
    if (!hyd) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch {
      /* ignora */
    }
  }, [st, hyd]);

  const ir = (e: Etapa, opts: { edit?: boolean; replace?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (e !== "mistura") q.set("etapa", e);
    if (opts.edit) q.set("edit", "1");
    const url = q.toString() ? `?${q}` : window.location.pathname;
    if (opts.replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  };

  const temPedido = !!st.atual || st.marmitas.length > 0;

  // Na tela da mistura sempre existe uma marmita em montagem (mais pedida pré-marcada).
  useEffect(() => {
    if (hyd && etapa === "mistura" && !st.atual && data.misturas.some((m) => m.available)) {
      setSt((p) => (p.atual ? p : { ...p, atual: padrao() }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hyd, etapa, st.atual]);

  // Guardas de navegação.
  useEffect(() => {
    if (!hyd) return;
    const precisaAtual = ["arroz", "maionese", "mandioca", "farofa", "revisao"].includes(etapa);
    const precisaPedido = ["adicionada", "data", "dados"].includes(etapa);
    if ((precisaAtual && !st.atual) || (precisaPedido && !temPedido)) ir("mistura", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hyd, etapa, st.atual, temPedido]);

  const idxEtapa = IDX[etapa];
  useEffect(() => {
    if (!hyd || !st.atual || idxEtapa <= st.atual.reached) return;
    setSt((p) => (p.atual ? { ...p, atual: { ...p.atual, reached: Math.max(p.atual.reached, idxEtapa) } } : p));
  }, [hyd, idxEtapa, st.atual]);

  if (!hyd) return <div className={c("root")} style={{ minHeight: "70vh" }} />;

  const atual: Draft | null = st.atual ? { ...st.atual, reached: Math.max(st.atual.reached, idxEtapa) } : null;
  const todas: Draft[] = [...st.marmitas, ...(atual ? [atual] : [])];
  const setAtual = (fn: (d: Draft) => Draft) => setSt((p) => (p.atual ? { ...p, atual: fn(p.atual) } : p));

  const valorMarmita = (d: Draft) => (misturaDe(d)?.priceCents ?? 0) * d.qtd;
  const bebidasCents = data.bebidas.reduce((a, b) => a + b.priceCents * (st.bebidas[b.key] ?? 0), 0);
  const pedidoCents = todas.reduce((a, d) => a + valorMarmita(d), 0) + bebidasCents;
  const isDelivery = deliveryMode === "DELIVERY";
  const freteCents = isDelivery ? data.deliveryFeeCents : 0;
  const qtdMarmitas = todas.reduce((a, d) => a + d.qtd, 0);

  const dias = data.kitchen.days;
  const diaSel = dias.find((d) => d.id === st.dayId) ?? dias[0];
  const slotObj = diaSel?.slots.find((x) => x.value === st.slot) ?? diaSel?.slots[0];
  const slotSel = slotObj?.value ?? null;
  const slotLabel = diaSel && slotObj ? `${diaSel.label} às ${slotObj.label}` : null;

  const setBebida = (k: string, q: number) =>
    setSt((p) => {
      const bebidas = { ...p.bebidas };
      if (q <= 0) delete bebidas[k];
      else bebidas[k] = Math.min(20, q);
      return { ...p, bebidas };
    });

  /* ---------- envio ---------- */
  async function enviar() {
    const e: Record<string, string> = {};
    if (!nome.trim()) e.nome = "Informe seu nome.";
    if (telefone.replace(/\D/g, "").length < 10) e.telefone = "Informe o WhatsApp com DDD.";
    if (!slotSel) e.slot = `Escolha o ${data.kitchen.diaLabel} e o horário.`;
    if (isDelivery) {
      if (!isDeliverableCep(cep)) e.cep = "No momento entregamos só em Jaú. Informe um CEP de Jaú ou escolha retirar.";
      if (!rua.trim()) e.rua = "Informe a rua.";
      if (!bairro.trim()) e.bairro = "Informe o bairro.";
    }
    setErros(e);
    if (Object.keys(e).length > 0) {
      setErroEnvio("Confira os campos destacados.");
      return;
    }
    if (enviando || !slotSel) return;
    setErroEnvio(null);
    setEnviando(true);

    // Uma linha por marmita montada (mesma composição → quantidade); bebidas somadas.
    const items: Array<{ productId: string; comboId: null; quantity: number }> = todas.map((d) => ({
      productId: d.misturaId,
      comboId: null,
      quantity: d.qtd,
    }));
    for (const b of data.bebidas) {
      const q = st.bebidas[b.key] ?? 0;
      if (q > 0) items.push({ productId: b.id, comboId: null, quantity: q });
    }

    // Observação pra cozinha: como montar cada marmita.
    const partes = todas.map((d, i) => `${i + 1}) ${d.qtd}× ${misturaDe(d)?.name ?? "Marmita"}: ${composicao(d)}`);
    const bebidasTxt = data.bebidas
      .filter((b) => (st.bebidas[b.key] ?? 0) > 0)
      .map((b) => `${st.bebidas[b.key]}× ${b.name}`)
      .join(", ");
    const notes = [
      `[Monte sua Marmita] ${partes.join(" | ")}`,
      bebidasTxt ? `Bebidas: ${bebidasTxt}` : null,
      obs.trim() ? `Obs: ${obs.trim()}` : null,
    ]
      .filter(Boolean)
      .join(" — ")
      .slice(0, 500);

    const sig = JSON.stringify({ items, notes, nome, telefone, slotSel, deliveryMode, cep, rua, numero, bairro });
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
          requestedFor: slotSel,
          kind: "SEMANAL",
          kitchenScheduled: true,
          deliveryMode,
          cep: isDelivery ? normalizeCep(cep) : undefined,
          address: isDelivery ? rua : undefined,
          addressNumber: isDelivery ? numero : undefined,
          addressComplement: isDelivery ? complemento : undefined,
          neighborhood: isDelivery ? bairro : undefined,
          reference: isDelivery ? referencia : undefined,
          notes,
          items,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErroEnvio(json.error ?? "Não foi possível enviar a encomenda. Tente de novo.");
        setEnviando(false);
        return;
      }
      trackLead("encomenda", (pedidoCents + freteCents) / 100, json.id);
      try {
        localStorage.removeItem(KEY);
      } catch {
        /* ignora */
      }
      router.push(`/encomenda/${json.id}`);
    } catch {
      setErroEnvio("Falha de conexão. Tente novamente.");
      setEnviando(false);
    }
  }

  /* ================================================================ */

  const cabecalho = (step: "mistura" | LadoKey) => {
    const idx = IDX[step];
    const voltar = () => {
      if (editando) ir("revisao");
      else if (idx > 1) ir(PASSOS[idx - 2]);
      else window.history.back();
    };
    return (
      <div className={c("cabecalho")}>
        <div className={c("topbar")}>
          {idx > 1 || editando ? (
            <button type="button" className={c("btn-voltar")} onClick={voltar} aria-label="Voltar">
              <Svg html={ICON.voltar} />
            </button>
          ) : null}
          <span className={c("topbar-titulo")}>Monte a sua marmita</span>
        </div>
        <div className={c("progresso")}>
          <div className={c("progresso-legenda")}>
            Etapa {idx} de {TOTAL_ETAPAS}
          </div>
          <div className={c("progresso-trilha")} role="group" aria-label="Progresso da marmita">
            {PASSOS.map((p, i) => {
              const sidx = i + 1;
              const feito = sidx < idx;
              return (
                <button
                  key={p}
                  type="button"
                  className={c("progresso-seg", feito && "feito", sidx === idx && "atual")}
                  onClick={feito ? () => ir(p) : undefined}
                  tabIndex={feito ? 0 : -1}
                  aria-label={feito ? `Voltar para a etapa ${sidx}` : undefined}
                  aria-hidden={feito ? undefined : true}
                />
              );
            })}
            <button type="button" className={c("progresso-seg")} tabIndex={-1} aria-hidden="true" />
          </div>
        </div>
      </div>
    );
  };

  const linhasParciais = (d: Draft) => {
    const itens: Array<{ nome: string; preco: string; vazio?: boolean }> = [];
    const m = misturaDe(d);
    if (m) itens.push({ nome: m.name, preco: fmt(m.priceCents) });
    data.lados.forEach((l, i) => {
      if (i + 2 > d.reached) return;
      itens.push(d.sem[l.key] ? { nome: `Sem ${l.nome.toLowerCase()}`, preco: "—", vazio: true } : { nome: l.nome, preco: "incluso" });
    });
    return itens.map((it, i) => (
      <li key={i}>
        <span className={c("r-nome", it.vazio && "vazio")}>{it.nome}</span>
        <span className={c("r-preco")}>{it.preco}</span>
      </li>
    ));
  };

  const resumoLateral = (d: Draft) => (
    <>
      <details className={c("resumo")}>
        <summary>
          Sua marmita até agora <Svg html={ICON.chev} className={c("chev")} />
        </summary>
        <ul className={c("resumo-lista")}>{linhasParciais(d)}</ul>
      </details>
    </>
  );
  const aside = (d: Draft) => (
    <aside className={c("summary-aside")}>
      <h3>Sua marmita</h3>
      <ul className={c("resumo-lista")}>
        {linhasParciais(d)}
        <li className={c("r-total")}>
          <span className={c("r-nome")}>Total</span>
          <span className={c("r-preco")}>{fmt(misturaDe(d)?.priceCents ?? 0)}</span>
        </li>
      </ul>
    </aside>
  );

  const resumoPedido = (titulo: string, opts: { comAcoes?: boolean; extraLinhas?: React.ReactNode } = {}) => (
    <div className={c("add-resumo")}>
      <h3>{titulo}</h3>
      <ul>
        {todas.map((d, i) => {
          const ehAtual = atual !== null && i === todas.length - 1;
          return (
            <Lista key={i}>
              <li className={c("combo-titulo")}>
                <span>
                  {d.qtd}× {misturaDe(d)?.name ?? "Marmita"}
                </span>
                {opts.comAcoes ? (
                  ehAtual ? (
                    <button type="button" className={c("link-mini")} onClick={() => ir("revisao")}>
                      Alterar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={c("link-mini")}
                      onClick={() => setSt((p) => ({ ...p, marmitas: p.marmitas.filter((_, j) => j !== i) }))}
                    >
                      Remover
                    </button>
                  )
                ) : (
                  <span />
                )}
              </li>
              <li className={c(Object.values(d.sem).some(Boolean) && "vazio")}>
                <span>{composicao(d) === "completa" ? "Completa" : composicao(d)}</span>
                <span>{fmt(valorMarmita(d))}</span>
              </li>
            </Lista>
          );
        })}
        {data.bebidas
          .filter((b) => (st.bebidas[b.key] ?? 0) > 0)
          .map((b) => {
            const q = st.bebidas[b.key];
            return (
              <li key={b.key} className={c("extra")}>
                <span>
                  {q > 1 ? `${q}× ` : ""}
                  {b.name}
                </span>
                <span>{fmt(b.priceCents * q)}</span>
              </li>
            );
          })}
        {opts.extraLinhas}
        <li className={c("total")}>
          <span>Total</span>
          <span>{fmt(pedidoCents + (opts.extraLinhas ? freteCents : 0))}</span>
        </li>
      </ul>
    </div>
  );

  /* ---------------- 1 — mistura ---------------- */
  const telaMistura = (d: Draft | null) => (
    <div className={c("tem-aside")}>
      {cabecalho("mistura")}
      <div className={c("layout-wide")}>
        <div className={c("shell")} style={{ padding: 0 }}>
          <h1 className={c("pergunta")}>Escolha sua mistura</h1>
          <p className={c("pergunta-sub")}>Marmita caprichada com arroz, maionese, mandioca com bacon e farofa.</p>
          {st.marmitas.length > 0 && (
            <div className={c("banner-pedido")} style={{ margin: "0 0 12px" }}>
              <span>
                Você já tem {st.marmitas.reduce((a, m) => a + m.qtd, 0)} marmita
                {st.marmitas.reduce((a, m) => a + m.qtd, 0) > 1 ? "s" : ""} no pedido
              </span>
              <button type="button" className={c("link-mini")} onClick={() => ir("adicionada")}>
                Ver pedido
              </button>
            </div>
          )}
          {data.kitchen.hoursText && (
            <div className={c("aviso-horario")} style={{ margin: "0 0 14px" }}>
              <Svg html={ICON.relogio} />
              <div>
                As marmitas saem só no <b>{data.kitchen.hoursText}</b>. Monte agora e já agende.
              </div>
            </div>
          )}
          <ul className={c("opcoes")}>
            {data.misturas.map((m) => (
              <li key={m.id} className={c("opcao", !m.available && "esgotado")}>
                <input
                  type="radio"
                  name="mistura"
                  id={`mm-${m.id}`}
                  checked={m.available && d?.misturaId === m.id}
                  disabled={!m.available}
                  onChange={() => setAtual((x) => ({ ...x, misturaId: m.id }))}
                />
                <label htmlFor={`mm-${m.id}`}>
                  <Tile url={m.imageUrl} icon={m.tipo} />
                  <span className={c("op-corpo")}>
                    {m.popular && (
                      <span className={c("selo", "selo-ambar")}>
                        <Svg html={ICON.estrela} /> Mais pedida
                      </span>
                    )}
                    <span className={c("op-nome")}>{m.label}</span>
                    <span className={c("op-meta")}>{m.meta}</span>
                    <span className={c("op-preco")}>{fmt(m.priceCents)}</span>
                    {!m.available && <span className={c("tag-esgotado")}>Indisponível no momento</span>}
                  </span>
                  <span className={c("op-check")}>
                    <Svg html={ICON.check} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {d && resumoLateral(d)}
        </div>
        {d && aside(d)}
      </div>
    </div>
  );

  /* ---------------- 2–5 — acompanhamentos (Quero / Sem) ---------------- */
  const telaLado = (d: Draft, k: LadoKey) => {
    const lado = data.lados.find((l) => l.key === k)!;
    const sem = !!d.sem[k];
    const nomeMin = lado.nome.toLowerCase();
    return (
      <div className={c("tem-aside")}>
        {cabecalho(k)}
        <div className={c("layout-wide")}>
          <div className={c("shell")} style={{ padding: 0 }}>
            <h1 className={c("pergunta")}>{PERGUNTA[k]}</h1>
            <p className={c("pergunta-sub")}>Já vem na marmita, sem custo a mais. Se não quiser, é só marcar.</p>
            <ul className={c("opcoes")}>
              <li className={c("opcao")}>
                <input type="radio" name={`lado-${k}`} id={`lado-${k}-sim`} checked={!sem} onChange={() => setAtual((x) => ({ ...x, sem: { ...x.sem, [k]: false } }))} />
                <label htmlFor={`lado-${k}-sim`}>
                  <Tile url={lado.fotoUrl} icon={lado.icone} />
                  <span className={c("op-corpo")}>
                    <span className={c("op-nome")}>Quero {nomeMin}</span>
                    <span className={c("op-meta")}>Incluso na marmita</span>
                  </span>
                  <span className={c("op-check")}>
                    <Svg html={ICON.check} />
                  </span>
                </label>
              </li>
              <li className={c("opcao")}>
                <input type="radio" name={`lado-${k}`} id={`lado-${k}-nao`} checked={sem} onChange={() => setAtual((x) => ({ ...x, sem: { ...x.sem, [k]: true } }))} />
                <label htmlFor={`lado-${k}-nao`}>
                  <Tile url={data.fotoPoteVazio} icon={lado.icone} />
                  <span className={c("op-corpo")}>
                    <span className={c("op-nome")}>Sem {nomeMin}</span>
                    <span className={c("op-meta")}>A marmita vem sem {nomeMin}</span>
                  </span>
                  <span className={c("op-check")}>
                    <Svg html={ICON.check} />
                  </span>
                </label>
              </li>
            </ul>
            {resumoLateral(d)}
          </div>
          {aside(d)}
        </div>
      </div>
    );
  };

  /* ---------------- 6 — revisão + quantidade ---------------- */
  const telaRevisao = (d: Draft) => {
    const m = misturaDe(d);
    return (
      <div className={c("shell")}>
        <div className={c("topbar")}>
          <button type="button" className={c("btn-voltar")} onClick={() => ir("farofa")} aria-label="Voltar">
            <Svg html={ICON.voltar} />
          </button>
          <span className={c("topbar-titulo")}>Monte a sua marmita · Etapa 6 de 6</span>
        </div>
        <h1 className={c("pergunta")}>Confira sua marmita</h1>
        <p className={c("pergunta-sub")}>Toque em “Alterar” pra ajustar qualquer item.</p>
        <ul className={c("rev-lista")}>
          {m && (
            <li className={c("rev-item")}>
              <Tile url={m.imageUrl} icon={m.tipo} size="rev" />
              <span className={c("rev-corpo")}>
                <span className={c("rev-nome")}>Marmita de {m.label.toLowerCase()}</span>
                <span className={c("rev-meta")}>{m.meta}</span>
              </span>
              <span className={c("rev-preco")}>{fmt(m.priceCents)}</span>
              <button type="button" className={c("rev-alterar")} onClick={() => ir("mistura", { edit: true })}>
                Alterar
              </button>
            </li>
          )}
          {data.lados.map((l) => {
            const sem = !!d.sem[l.key];
            return (
              <li key={l.key} className={c("rev-item")}>
                <Tile url={sem ? data.fotoPoteVazio : l.fotoUrl} icon={l.icone} size="rev" />
                <span className={c("rev-corpo")}>
                  <span className={c("rev-nome")}>{sem ? `Sem ${l.nome.toLowerCase()}` : l.nome}</span>
                  <span className={c("rev-meta")}>{sem ? "não vai na marmita" : "incluso"}</span>
                </span>
                <button type="button" className={c("rev-alterar")} onClick={() => ir(l.key, { edit: true })}>
                  Alterar
                </button>
              </li>
            );
          })}
        </ul>
        <div className={c("rev-total")}>
          <div className={c("rev-sub-linha")} style={{ alignItems: "center", color: "var(--texto)", fontWeight: 600 }}>
            <span>Quantas marmitas assim?</span>
            <div className={c("stepper")} role="group" aria-label="Quantidade de marmitas">
              <button type="button" className={c("st-btn")} onClick={() => setAtual((x) => ({ ...x, qtd: Math.max(1, x.qtd - 1) }))} aria-label="Tirar uma">
                −
              </button>
              <span className={c("st-n")}>{d.qtd}</span>
              <button type="button" className={c("st-btn")} onClick={() => setAtual((x) => ({ ...x, qtd: Math.min(20, x.qtd + 1) }))} aria-label="Adicionar mais uma">
                +
              </button>
            </div>
          </div>
          <div className={c("rev-total-linha")} style={{ marginTop: 10 }}>
            <span>Total</span>
            <span className={c("v")}>{fmt(valorMarmita(d))}</span>
          </div>
        </div>
      </div>
    );
  };

  /* ---------------- marmita montada + bebidas ---------------- */
  const telaAdicionada = () => (
    <div className={c("shell", "no-footer")}>
      <div className={c("check-grande")}>
        <Svg html={ICON.check} />
      </div>
      <h1 className={c("add-titulo")}>Marmita montada!</h1>
      <p className={c("add-sub")}>Adicione uma bebida gelada ou já escolha o {data.kitchen.diaLabel}.</p>
      {resumoPedido("Resumo do pedido", { comAcoes: true })}
      {data.bebidas.length > 0 && (
        <div className={c("upsell")}>
          <h2 className={c("upsell-titulo")}>Quer uma bebida gelada?</h2>
          <p className={c("upsell-sub")}>Pra acompanhar a marmita.</p>
          <div className={c("addon-grupo")}>
            <h3>Bebidas</h3>
            <ul className={c("refri-lista")}>
              {data.bebidas.map((b) => {
                const q = st.bebidas[b.key] ?? 0;
                return (
                  <li key={b.key} className={c("refri-card", q > 0 && "on")}>
                    <Tile url={b.imageUrl} icon={b.icone} size="small" />
                    <span className={c("refri-corpo")}>
                      <span className={c("op-nome")}>{b.name}</span>
                      <span className={c("op-preco")}>+ {fmt(b.priceCents)}</span>
                    </span>
                    {q > 0 ? (
                      <div className={c("stepper")} role="group" aria-label={`Quantidade de ${b.name}`}>
                        <button type="button" className={c("st-btn")} onClick={() => setBebida(b.key, q - 1)} aria-label="Tirar um">
                          −
                        </button>
                        <span className={c("st-n")}>{q}</span>
                        <button type="button" className={c("st-btn")} onClick={() => setBebida(b.key, q + 1)} aria-label="Adicionar mais um">
                          +
                        </button>
                      </div>
                    ) : (
                      <button type="button" className={c("refri-add")} onClick={() => setBebida(b.key, 1)}>
                        Adicionar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
      <div className={c("acoes")}>
        <button type="button" className={c("btn", "full")} onClick={() => ir("data")}>
          Escolher o {data.kitchen.diaLabel} e finalizar
        </button>
        <button
          type="button"
          className={c("btn", "btn-sec", "full")}
          onClick={() => {
            setSt((p) => ({ ...p, marmitas: p.atual ? [...p.marmitas, { ...p.atual, reached: 6 }] : p.marmitas, atual: null }));
            ir("mistura");
          }}
        >
          Montar outra marmita
        </button>
      </div>
    </div>
  );

  /* ---------------- dia e horário ---------------- */
  const telaData = () => (
    <div className={c("shell")}>
      <div className={c("topbar")}>
        <button type="button" className={c("btn-voltar")} onClick={() => ir("adicionada")} aria-label="Voltar">
          <Svg html={ICON.voltar} />
        </button>
        <span className={c("topbar-titulo")}>Encomenda · data e horário</span>
      </div>
      <h1 className={c("pergunta")}>Pra qual {data.kitchen.diaLabel}?</h1>
      <p className={c("pergunta-sub")}>
        {data.kitchen.hoursText ? `As marmitas saem no ${data.kitchen.hoursText}. ` : ""}Escolha o dia e o horário.
      </p>
      {dias.length === 0 ? (
        <div className={c("removido-aviso")}>
          <b>Sem horários disponíveis agora.</b>
          <br />
          Fale com a gente pelo WhatsApp que a gente encaixa sua encomenda.
        </div>
      ) : (
        <>
          <ul className={c("opcoes")}>
            {dias.map((dia) => (
              <li key={dia.id} className={c("opcao")}>
                <input
                  type="radio"
                  name="data"
                  id={`dt-${dia.id}`}
                  checked={diaSel?.id === dia.id}
                  onChange={() => setSt((p) => ({ ...p, dayId: dia.id, slot: dia.slots[0]?.value ?? null }))}
                />
                <label htmlFor={`dt-${dia.id}`}>
                  <span className={c("op-corpo")}>
                    <span className={c("op-nome")}>{dia.label}</span>
                    {dia.meta && <span className={c("op-meta")}>{dia.meta}</span>}
                  </span>
                  <span className={c("op-check")}>
                    <Svg html={ICON.check} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className={c("campo")}>
            <label htmlFor="hora">Horário</label>
            <select
              id="hora"
              className={c("campo-select")}
              value={slotSel ?? ""}
              onChange={(ev) => {
                const v = ev.target.value;
                setSt((p) => ({ ...p, dayId: diaSel?.id ?? null, slot: v }));
              }}
            >
              {diaSel?.slots.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {resumoPedido("Seu pedido")}
    </div>
  );

  /* ---------------- dados + envio ---------------- */
  const telaDados = () => (
    <div className={c("shell")}>
      <div className={c("topbar")}>
        <button type="button" className={c("btn-voltar")} onClick={() => ir("data")} aria-label="Voltar">
          <Svg html={ICON.voltar} />
        </button>
        <span className={c("topbar-titulo")}>Encomenda · última etapa</span>
      </div>
      <h1 className={c("pergunta")}>Seus dados</h1>
      <p className={c("pergunta-sub")}>Pra gente confirmar sua encomenda pelo WhatsApp.</p>

      <div className={c("campo")}>
        <label htmlFor="mm-nome">Seu nome</label>
        <input id="mm-nome" className={c("campo-input")} autoComplete="name" value={nome} onChange={(ev) => setNome(ev.target.value)} placeholder="João da Silva" />
        {erros.nome && <span className={c("campo-erro")}>{erros.nome}</span>}
      </div>
      <div className={c("campo")}>
        <label htmlFor="mm-tel">WhatsApp (com DDD)</label>
        <input id="mm-tel" className={c("campo-input")} type="tel" inputMode="tel" autoComplete="tel" value={telefone} onChange={(ev) => setTelefone(ev.target.value)} placeholder="(14) 99999-9999" />
        {erros.telefone && <span className={c("campo-erro")}>{erros.telefone}</span>}
      </div>

      <h2 className={c("upsell-titulo")} style={{ marginTop: 24, marginBottom: 12 }}>
        Como você quer receber?
      </h2>
      <ul className={c("opcoes")}>
        {data.pickupEnabled && (
          <li className={c("opcao")}>
            <input type="radio" name="modo" id="mm-modo-pickup" checked={!isDelivery} onChange={() => setDeliveryMode("PICKUP")} />
            <label htmlFor="mm-modo-pickup">
              <span className={c("op-corpo")}>
                <span className={c("op-nome")}>Retirar na Casa Roxa</span>
                <span className={c("op-meta")}>Sem custo</span>
              </span>
              <span className={c("op-check")}>
                <Svg html={ICON.check} />
              </span>
            </label>
          </li>
        )}
        {data.deliveryEnabled && (
          <li className={c("opcao")}>
            <input type="radio" name="modo" id="mm-modo-delivery" checked={isDelivery} onChange={() => setDeliveryMode("DELIVERY")} />
            <label htmlFor="mm-modo-delivery">
              <span className={c("op-corpo")}>
                <span className={c("op-nome")}>Entrega em Jaú</span>
                <span className={c("op-meta")}>Só para endereços de Jaú</span>
                {data.deliveryFeeCents > 0 && <span className={c("op-preco")}>+ {fmt(data.deliveryFeeCents)}</span>}
              </span>
              <span className={c("op-check")}>
                <Svg html={ICON.check} />
              </span>
            </label>
          </li>
        )}
      </ul>

      {isDelivery && (
        <>
          <div className={c("campo")}>
            <label htmlFor="mm-cep">CEP</label>
            <input id="mm-cep" className={c("campo-input")} inputMode="numeric" autoComplete="postal-code" value={cep} onChange={(ev) => setCep(formatCep(ev.target.value))} placeholder="17200-000" />
            {erros.cep && <span className={c("campo-erro")}>{erros.cep}</span>}
          </div>
          <div className={c("campo")}>
            <label htmlFor="mm-rua">Rua</label>
            <input id="mm-rua" className={c("campo-input")} autoComplete="address-line1" value={rua} onChange={(ev) => setRua(ev.target.value)} />
            {erros.rua && <span className={c("campo-erro")}>{erros.rua}</span>}
          </div>
          <div className={c("campos-linha")}>
            <div className={c("campo")}>
              <label htmlFor="mm-num">Número</label>
              <input id="mm-num" className={c("campo-input")} value={numero} onChange={(ev) => setNumero(ev.target.value)} />
            </div>
            <div className={c("campo")}>
              <label htmlFor="mm-bairro">Bairro</label>
              <input id="mm-bairro" className={c("campo-input")} value={bairro} onChange={(ev) => setBairro(ev.target.value)} />
              {erros.bairro && <span className={c("campo-erro")}>{erros.bairro}</span>}
            </div>
          </div>
          <div className={c("campo")}>
            <label htmlFor="mm-comp">Complemento (opcional)</label>
            <input id="mm-comp" className={c("campo-input")} value={complemento} onChange={(ev) => setComplemento(ev.target.value)} />
          </div>
          <div className={c("campo")}>
            <label htmlFor="mm-ref">Ponto de referência (opcional)</label>
            <input id="mm-ref" className={c("campo-input")} value={referencia} onChange={(ev) => setReferencia(ev.target.value)} />
          </div>
        </>
      )}

      <div className={c("campo")}>
        <label htmlFor="mm-obs">Observações (opcional)</label>
        <textarea id="mm-obs" className={c("campo-textarea")} value={obs} maxLength={200} onChange={(ev) => setObs(ev.target.value)} placeholder="Algum pedido especial…" />
      </div>

      {resumoPedido("Seu pedido", {
        extraLinhas: (
          <>
            {isDelivery && freteCents > 0 && (
              <li>
                <span>Entrega em Jaú</span>
                <span>{fmt(freteCents)}</span>
              </li>
            )}
            {slotLabel && (
              <li>
                <span>{isDelivery ? "Entrega" : "Retirada"}</span>
                <span>{slotLabel}</span>
              </li>
            )}
          </>
        ),
      })}
      {erros.slot && <span className={c("campo-erro")}>{erros.slot}</span>}

      <div className={c("aviso-pendente")}>
        <Svg html={ICON.relogio} />
        <div>
          Sua encomenda fica <b>pendente</b> até a Casa Roxa confirmar pelo WhatsApp. Pagamento combinado na retirada ou entrega.
        </div>
      </div>
      {erroEnvio && <div className={c("erro-envio")}>{erroEnvio}</div>}
    </div>
  );

  /* ---------------- rodapé ---------------- */
  let footer: { rot: string; cents: number; label: string; onClick: () => void; verde?: boolean; disabled?: boolean } | null = null;
  if (atual && (etapa === "mistura" || PASSOS.includes(etapa as LadoKey))) {
    const p = etapa as "mistura" | LadoKey;
    footer = {
      rot: "Total da marmita",
      cents: misturaDe(atual)?.priceCents ?? 0,
      label: editando ? "Salvar e voltar para a revisão" : "Continuar",
      onClick: () => {
        if (editando) return ir("revisao");
        const i = PASSOS.indexOf(p);
        ir(i < PASSOS.length - 1 ? PASSOS[i + 1] : "revisao");
      },
    };
  } else if (atual && etapa === "revisao") {
    footer = {
      rot: atual.qtd > 1 ? `Total (${atual.qtd} marmitas)` : "Total da marmita",
      cents: valorMarmita(atual),
      label: "Adicionar ao pedido",
      onClick: () => ir("adicionada"),
    };
  } else if (etapa === "data" && temPedido) {
    footer = { rot: `Total (${qtdMarmitas} marmita${qtdMarmitas > 1 ? "s" : ""})`, cents: pedidoCents, label: "Continuar", onClick: () => ir("dados"), disabled: !slotSel };
  } else if (etapa === "dados" && temPedido) {
    footer = { rot: "Total", cents: pedidoCents + freteCents, label: enviando ? "Enviando…" : "Enviar encomenda", onClick: enviar, verde: true, disabled: enviando };
  }

  let tela: React.ReactNode = null;
  if (etapa === "mistura") tela = telaMistura(atual);
  else if (PASSOS.includes(etapa as LadoKey) && atual) tela = telaLado(atual, etapa as LadoKey);
  else if (etapa === "revisao" && atual) tela = telaRevisao(atual);
  else if (etapa === "adicionada" && temPedido) tela = telaAdicionada();
  else if (etapa === "data" && temPedido) tela = telaData();
  else if (etapa === "dados" && temPedido) tela = telaDados();

  return (
    <div className={c("root")}>
      {tela}
      {footer && (
        <div className={c("footer")}>
          <div className={c("footer-inner")}>
            <div className={c("footer-total")}>
              <div className={c("rot")}>{footer.rot}</div>
              <TotalVal cents={footer.cents} />
            </div>
            <button type="button" className={c("btn", footer.verde && "btn-whats")} onClick={footer.onClick} disabled={footer.disabled}>
              {footer.verde && <Svg html={ICON.whats} />}
              {footer.label}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
