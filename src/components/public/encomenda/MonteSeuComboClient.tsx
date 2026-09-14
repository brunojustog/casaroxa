"use client";

/*
 * Monte seu Combo — porte fiel do protótipo `prototipos/monte-seu-combo` (combo.js/combo.css).
 * Telas: 01 escolha o combo → 02 carne → 03 arroz → 04 mandioca → 05 farofa →
 * 06 maionese → 07 revisão → 08 combo montado (extras) → 09 data → dados + envio.
 * No fim vira ENCOMENDA (fila de aprovação), com cada item como linha de produto
 * (cupom da cozinha itemizado). Estado do combo em localStorage (sem dados pessoais).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { trackLead } from "@/lib/analytics-events";
import { formatCep, isDeliverableCep, normalizeCep } from "@/lib/delivery-area";
import { precoCombo } from "@/domain/monte-seu-combo";
import type {
  FunnelAddon,
  FunnelCarne,
  FunnelData,
  FunnelOption,
  IconKey,
  SideKey,
} from "@/app/(site)/encomenda/combos/page";
import s from "./MonteSeuCombo.module.css";

const c = (...names: Array<string | false | null | undefined>) =>
  names
    .filter(Boolean)
    .map((n) => s[n as string] ?? "")
    .join(" ");

const fmt = (cents: number) => "R$ " + (cents / 100).toFixed(2).replace(".", ",");

/* ---------------- Constantes do protótipo ---------------- */

const LADOS: SideKey[] = ["arroz", "mandioca", "farofa", "maionese"];
const META: Record<SideKey, { idx: number; pergunta: string; pular: string; semLabel: string }> = {
  arroz: { idx: 2, pergunta: "Quanto de arroz?", pular: "Não quero arroz", semLabel: "Sem arroz" },
  mandioca: { idx: 3, pergunta: "Quanto de mandioca?", pular: "Não quero mandioca", semLabel: "Sem mandioca" },
  farofa: { idx: 4, pergunta: "Quanto de farofa?", pular: "Não quero farofa", semLabel: "Sem farofa" },
  maionese: { idx: 5, pergunta: "Quanto de maionese?", pular: "Não quero maionese", semLabel: "Sem maionese" },
};
const TOTAL_ETAPAS = 6; // 5 escolhas + revisão

type Tipo = "costela" | "frango";
type Etapa = "inicio" | "carne" | SideKey | "revisao" | "adicionado" | "data" | "dados";
const ETAPAS: Etapa[] = ["inicio", "carne", "arroz", "mandioca", "farofa", "maionese", "revisao", "adicionado", "data", "dados"];
const IDX_ETAPA: Partial<Record<Etapa, number>> = {
  carne: 1, arroz: 2, mandioca: 3, farofa: 4, maionese: 5, revisao: 5, adicionado: 5, data: 5, dados: 5,
};

type Draft = {
  tipo: Tipo;
  carneId: string;
  /** id da opção escolhida, "none" = "Não quero", ausente = segue a sugestão. */
  escolhas: Partial<Record<SideKey, string>>;
  /** Etapa mais avançada alcançada (o total só soma até aqui). */
  reached: number;
};
type Salvo = {
  v: 2;
  atual: Draft | null;
  combos: Draft[];
  extras: Record<string, number>;
  dayId: string | null;
  slot: string | null;
};
const KEY = "casaroxa_monte_combo_v2";
const VAZIO: Salvo = { v: 2, atual: null, combos: [], extras: {}, dayId: null, slot: null };

const NOME_COMBO: Record<Tipo, string> = { costela: "Combo Costela", frango: "Combo Frango" };

/* ---------------- Ícones (idênticos ao protótipo) ---------------- */

const ICON = {
  voltar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  estrela: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.8 6.1 20.8l1.2-6.6L2.5 9l6.6-.9z"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M6 9l6 6 6-6"/></svg>',
  relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  coracao: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5.5 6 5.5c2 0 3.2 1.2 4 2.3.8-1.1 2-2.3 4-2.3 3.5 0 5 3.5 3.5 6.5C19 16.5 12 21 12 21z"/></svg>',
  whats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5.6 0 1-.5 1-1.1v-.9l-2-1-1 1a4.5 4.5 0 0 1-2-2l1-1-1-2h-.9C9.5 8 9 8.5 9 9.5z"/></svg>',
};
const S0 = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
const ICONES: Record<IconKey, string> = {
  costela: S0 + '<rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 6.5v11M12 6.5v11M15 6.5v11"/></svg>',
  frango: S0 + '<path d="M15.5 4a4.5 4.5 0 0 0-3.2 7.7l-5 5a2.6 2.6 0 1 0 1.8 1.8l5-5A4.5 4.5 0 0 0 15.5 4z"/></svg>',
  arroz: S0 + '<path d="M4 11h16a8 8 0 0 1-16 0z"/><path d="M8.5 5.5v2M12 5v2.5M15.5 5.5v2"/></svg>',
  mandioca: S0 + '<path d="M6.5 17.5c-1.5-1.5-1.3-4.2.5-6l4-4c1.8-1.8 4.5-2 6-.5s1.3 4.2-.5 6l-4 4c-1.8 1.8-4.5 2-6 .5z"/><path d="M9 12l1.5 1.5M12 9l1.5 1.5"/></svg>',
  farofa: S0 + '<path d="M4 12h16a8 8 0 0 1-16 0z"/><circle cx="9" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r=".7" fill="currentColor" stroke="none"/><circle cx="15" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="10.5" cy="9.6" r=".7" fill="currentColor" stroke="none"/><circle cx="13.5" cy="9.6" r=".7" fill="currentColor" stroke="none"/></svg>',
  maionese: S0 + '<path d="M7 9h10v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M8 9V7a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M9.5 4.5h5"/></svg>',
  garrafa: S0 + '<path d="M10 3h4M13.5 3v3.2c0 .6.3 1.1.8 1.5A3 3 0 0 1 15.5 11v7a3 3 0 0 1-3 3h-1a3 3 0 0 1-3-3v-7a3 3 0 0 1 1.2-2.3c.5-.4.8-.9.8-1.5V3"/><path d="M8.5 13h7"/></svg>',
  lata: S0 + '<rect x="7" y="5" width="10" height="15" rx="2.5"/><path d="M7.5 8h9"/><path d="M11 5.2 12 3.5l1 1.7"/></svg>',
  sobremesa: S0 + '<path d="M12 5 4.5 17h15z"/><path d="M4.5 17v2.2h15V17"/><path d="M8 13h8"/></svg>',
};

function Svg({ html, className }: { html: string; className?: string }) {
  return <span className={className} aria-hidden="true" style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Tile visual: foto real por cima (se houver), ícone como base/fallback. */
function Tile({ url, icon, size }: { url: string | null; icon: IconKey; size?: "small" | "rev" }) {
  const [erro, setErro] = useState(false);
  return (
    <span className={c("op-foto", size)}>
      {url && !erro ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" loading="lazy" onError={() => setErro(true)} />
      ) : null}
      <span className={c("op-icone")} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONES[icon] }} />
    </span>
  );
}

/** Valor do rodapé com o "flash" do protótipo quando o total muda. */
function TotalVal({ cents }: { cents: number }) {
  const prev = useRef(cents);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== cents) {
      prev.current = cents;
      setN((x) => x + 1);
    }
  }, [cents]);
  return (
    <div key={n} className={c("val", n > 0 && "flash")}>
      {fmt(cents)}
    </div>
  );
}

function Lista({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Foto da "porta" (tela 01): some e deixa o ícone se não carregar. */
function PortaFoto({ url, alt }: { url: string; alt: string }) {
  const [erro, setErro] = useState(false);
  if (erro) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} loading="lazy" onError={() => setErro(true)} />;
}

/* ================================================================== */

export function MonteSeuComboClient({ data }: { data: FunnelData }) {
  const router = useRouter();
  const sp = useSearchParams();
  const etapaUrl = sp.get("etapa") as Etapa | null;
  const etapa: Etapa = etapaUrl && ETAPAS.includes(etapaUrl) ? etapaUrl : "inicio";
  const editando = sp.get("edit") === "1";

  const [hyd, setHyd] = useState(false);
  const [st, setSt] = useState<Salvo>(VAZIO);

  // Dados do cliente — só em memória (não persiste nome/telefone no aparelho).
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

  /* ---------- catálogo ---------- */
  const todasCarnes = useMemo(() => [...data.carnes.costela, ...data.carnes.frango], [data]);
  const addonsFlat = useMemo(() => data.addons.flatMap((g) => g.itens), [data]);

  const carneDe = (d: Draft): FunnelCarne | undefined => todasCarnes.find((x) => x.id === d.carneId);
  const opcaoDe = (k: SideKey, id: string | undefined): FunnelOption | undefined =>
    id ? data.lados[k].find((o) => o.id === id) : undefined;

  /** Escolha efetiva: "none" se removido, senão a salva (se disponível) ou a sugestão. */
  const escolhaDe = (d: Draft, k: SideKey): string => {
    const v = d.escolhas[k];
    if (v === "none") return "none";
    if (v && opcaoDe(k, v)?.available) return v;
    return carneDe(d)?.sugestao[k] ?? "none";
  };
  const contaStep = (d: Draft, k: SideKey) => META[k].idx <= d.reached;

  const totalDraft = (d: Draft) => {
    let t = carneDe(d)?.priceCents ?? 0;
    for (const k of LADOS) {
      if (!contaStep(d, k)) continue;
      const o = opcaoDe(k, escolhaDe(d, k));
      if (o) t += o.priceCents;
    }
    return t;
  };
  const linhasResumo = (d: Draft) => {
    const itens: Array<{ nome: string; preco: string; vazio?: boolean }> = [];
    const carne = carneDe(d);
    if (carne) itens.push({ nome: carne.name, preco: fmt(carne.priceCents) });
    for (const k of LADOS) {
      if (!contaStep(d, k)) continue;
      const esc = escolhaDe(d, k);
      const o = opcaoDe(k, esc);
      if (esc === "none" || !o) itens.push({ nome: META[k].semLabel, preco: "—", vazio: true });
      else itens.push({ nome: o.name, preco: fmt(o.priceCents) });
    }
    return itens;
  };

  /** Preço final do combo completo (preço de combo se elegível) — mesma regra do servidor. */
  const precoDe = (nome: string): number | undefined => {
    const o = [...todasCarnes, ...LADOS.flatMap((k) => data.lados[k])].find((x) => x.name === nome && x.available);
    return o?.priceCents;
  };
  const precoFinal = (d: Draft) => {
    const carne = carneDe(d);
    const lados = Object.fromEntries(
      LADOS.map((k) => [k, opcaoDe(k, escolhaDe(d, k))?.name ?? null]),
    ) as Record<SideKey, string | null>;
    return precoCombo({ carneName: carne?.name ?? "", lados, precoDe });
  };

  const carnePadrao = (tipo: Tipo): string => {
    const lista = data.carnes[tipo].filter((x) => x.available);
    return (lista.find((x) => x.popular) ?? lista[0])?.id ?? "";
  };

  /* ---------- persistência ---------- */
  useEffect(() => {
    let salvo: Salvo = VAZIO;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const p = JSON.parse(raw) as Salvo;
        if (p && p.v === 2) salvo = { ...VAZIO, ...p };
      }
    } catch {
      /* sem storage: segue do zero */
    }
    // Descarta combos cuja carne sumiu/ficou indisponível; extras que não existem mais.
    const valido = (d: Draft | null) => !!d && todasCarnes.some((x) => x.id === d.carneId && x.available);
    const extras: Record<string, number> = {};
    for (const [k, q] of Object.entries(salvo.extras ?? {})) {
      if (addonsFlat.some((a) => a.key === k) && q > 0) extras[k] = Math.min(20, Math.floor(q));
    }
    setSt({
      ...salvo,
      atual: valido(salvo.atual) ? salvo.atual : null,
      combos: (salvo.combos ?? []).filter(valido),
      extras,
    });
    setHyd(true);
  }, [todasCarnes, addonsFlat]);

  useEffect(() => {
    if (!hyd) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch {
      /* ignora */
    }
  }, [st, hyd]);

  /* ---------- navegação (URL ?etapa=, o voltar do navegador funciona) ---------- */
  const ir = (e: Etapa, opts: { edit?: boolean; replace?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (e !== "inicio") q.set("etapa", e);
    if (opts.edit) q.set("edit", "1");
    const url = q.toString() ? `?${q}` : window.location.pathname;
    if (opts.replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  };

  const temPedido = !!st.atual || st.combos.length > 0;

  // Guardas: etapas do combo exigem um combo em montagem; o fechamento exige pedido.
  useEffect(() => {
    if (!hyd) return;
    const precisaAtual = ["carne", "arroz", "mandioca", "farofa", "maionese", "revisao"].includes(etapa);
    const precisaPedido = ["adicionado", "data", "dados"].includes(etapa);
    if ((precisaAtual && !st.atual) || (precisaPedido && !temPedido)) ir("inicio", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hyd, etapa, st.atual, temPedido]);

  // "Alcançado": ao chegar numa etapa, o total passa a somá-la.
  const idxEtapa = IDX_ETAPA[etapa] ?? 0;
  useEffect(() => {
    if (!hyd || !st.atual || idxEtapa <= st.atual.reached) return;
    setSt((p) => (p.atual ? { ...p, atual: { ...p.atual, reached: Math.max(p.atual.reached, idxEtapa) } } : p));
  }, [hyd, idxEtapa, st.atual]);

  if (!hyd) return <div className={c("root")} style={{ minHeight: "70vh" }} />;

  const atual: Draft | null = st.atual ? { ...st.atual, reached: Math.max(st.atual.reached, idxEtapa) } : null;
  const todosCombos: Draft[] = [...st.combos, ...(atual ? [atual] : [])];
  const setAtual = (fn: (d: Draft) => Draft) => setSt((p) => (p.atual ? { ...p, atual: fn(p.atual) } : p));

  const extrasCents = addonsFlat.reduce((acc, a) => acc + a.priceCents * (st.extras[a.key] ?? 0), 0);
  const pedidoCents = todosCombos.reduce((acc, d) => acc + precoFinal(d).totalCents, 0) + extrasCents;
  const isDelivery = deliveryMode === "DELIVERY";
  const freteCents = isDelivery ? data.deliveryFeeCents : 0;

  const dias = data.kitchen.days;
  const diaSel = dias.find((d) => d.id === st.dayId) ?? dias[0];
  const slotObj = diaSel?.slots.find((x) => x.value === st.slot) ?? diaSel?.slots[0];
  const slotSel = slotObj?.value ?? null;
  const slotLabel = diaSel && slotObj ? `${diaSel.label} às ${slotObj.label}` : null;

  const bannerAddon = data.bannerSobremesa ? addonsFlat.find((a) => a.key === data.bannerSobremesa!.addonKey) ?? null : null;

  const setExtra = (k: string, q: number) =>
    setSt((p) => {
      const extras = { ...p.extras };
      if (q <= 0) delete extras[k];
      else extras[k] = Math.min(20, q);
      return { ...p, extras };
    });

  /* ---------- envio ---------- */
  async function enviar() {
    const e: Record<string, string> = {};
    if (!nome.trim()) e.nome = "Informe seu nome.";
    if (telefone.replace(/\D/g, "").length < 10) e.telefone = "Informe o WhatsApp com DDD.";
    if (!slotSel) e.slot = "Escolha a data e o horário.";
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

    // Combos: só as ESCOLHAS — o servidor monta as linhas e aplica o preço de combo.
    const monteSeuCombo = todosCombos.map((d) => ({
      carneId: d.carneId,
      lados: Object.fromEntries(LADOS.map((k) => [k, opcaoDe(k, escolhaDe(d, k))?.id ?? null])) as Record<SideKey, string | null>,
    }));
    // Extras: linhas de produto a preço de tabela (somando repetidos).
    const qtd = new Map<string, number>();
    for (const a of addonsFlat) {
      const q = st.extras[a.key] ?? 0;
      if (q > 0) qtd.set(a.id, (qtd.get(a.id) ?? 0) + q);
    }
    const items = [...qtd.entries()].map(([productId, quantity]) => ({ productId, comboId: null, quantity }));

    // Observação pra cozinha: como montar cada combo (inclui o que o cliente tirou).
    const partes = todosCombos.map((d, i) => {
      const comps = [
        carneDe(d)?.name,
        ...LADOS.map((k) => opcaoDe(k, escolhaDe(d, k))?.name ?? META[k].semLabel.toLowerCase()),
      ];
      const p = precoFinal(d);
      const precoTxt = p.elegivel ? ` (preço de combo ${fmt(p.totalCents)})` : "";
      return `${NOME_COMBO[d.tipo]}${todosCombos.length > 1 ? ` ${i + 1}` : ""}: ${comps.filter(Boolean).join(", ")}${precoTxt}`;
    });
    const extrasTxt = addonsFlat
      .filter((a) => (st.extras[a.key] ?? 0) > 0)
      .map((a) => `${st.extras[a.key]}× ${a.name}`)
      .join(", ");
    const notes = [
      `[Monte seu Combo] ${partes.join(" | ")}`,
      extrasTxt ? `Extras: ${extrasTxt}` : null,
      obs.trim() ? `Obs: ${obs.trim()}` : null,
    ]
      .filter(Boolean)
      .join(" — ")
      .slice(0, 500);

    const sig = JSON.stringify({ monteSeuCombo, items, nome, telefone, slotSel, deliveryMode, cep, rua, numero, bairro });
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
          monteSeuCombo,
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
  /*  Pedaços de tela (funções que devolvem JSX — sem remontar estado) */
  /* ================================================================ */

  const cabecalho = (step: "carne" | SideKey) => {
    const idx = step === "carne" ? 1 : META[step].idx;
    const ordem: Array<"carne" | SideKey> = ["carne", ...LADOS];
    const voltar = () => {
      if (editando) ir("revisao");
      else if (idx === 1) ir("inicio");
      else ir(ordem[idx - 2]);
    };
    return (
      <div className={c("cabecalho")}>
        <div className={c("topbar")}>
          <button type="button" className={c("btn-voltar")} onClick={voltar} aria-label="Voltar">
            <Svg html={ICON.voltar} />
          </button>
          <span className={c("topbar-titulo")}>{atual ? NOME_COMBO[atual.tipo] : ""}</span>
        </div>
        <div className={c("progresso")}>
          <div className={c("progresso-legenda")}>
            Etapa {idx} de {TOTAL_ETAPAS}
          </div>
          <div className={c("progresso-trilha")} role="group" aria-label="Progresso do combo">
            {ordem.map((sx, i) => {
              const sidx = i + 1;
              const feito = sidx < idx;
              return (
                <button
                  key={sx}
                  type="button"
                  className={c("progresso-seg", feito && "feito", sidx === idx && "atual")}
                  onClick={feito ? () => ir(sx) : undefined}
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

  const itensResumo = (d: Draft) =>
    linhasResumo(d).map((it, i) => (
      <li key={i}>
        <span className={c("r-nome", it.vazio && "vazio")}>{it.nome}</span>
        <span className={c("r-preco")}>{it.preco}</span>
      </li>
    ));

  const resumoRecolhivel = (d: Draft) => (
    <details className={c("resumo")}>
      <summary>
        Seu combo até agora <Svg html={ICON.chev} className={c("chev")} />
      </summary>
      <ul className={c("resumo-lista")}>{itensResumo(d)}</ul>
    </details>
  );

  const aside = (d: Draft) => (
    <aside className={c("summary-aside")}>
      <h3>Seu combo</h3>
      <ul className={c("resumo-lista")}>
        {itensResumo(d)}
        <li className={c("r-total")}>
          <span className={c("r-nome")}>Total</span>
          <span className={c("r-preco")}>{fmt(totalDraft(d))}</span>
        </li>
      </ul>
    </aside>
  );

  const resumoPedido = (titulo: string, opts: { comAcoes?: boolean; extraLinhas?: React.ReactNode } = {}) => {
    const varios = todosCombos.length > 1;
    return (
      <div className={c("add-resumo")}>
        <h3>{titulo}</h3>
        <ul>
          {todosCombos.map((d, i) => {
            const ehAtual = atual !== null && i === todosCombos.length - 1;
            return (
              <Lista key={i}>
                {(varios || opts.comAcoes) && (
                  <li className={c("combo-titulo")}>
                    <span>
                      {NOME_COMBO[d.tipo]}
                      {varios ? ` ${i + 1}` : ""}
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
                          onClick={() => setSt((p) => ({ ...p, combos: p.combos.filter((_, j) => j !== i) }))}
                        >
                          Remover
                        </button>
                      )
                    ) : (
                      <span />
                    )}
                  </li>
                )}
                {linhasResumo({ ...d, reached: 5 }).map((it, j) => (
                  <li key={j} className={c(it.vazio && "vazio")}>
                    <span>{it.nome}</span>
                    <span>{it.preco}</span>
                  </li>
                ))}
                {(() => {
                  const p = precoFinal(d);
                  return p.descontoCents > 0 ? (
                    <li className={c("desconto")}>
                      <span>Desconto do combo</span>
                      <span>− {fmt(p.descontoCents)}</span>
                    </li>
                  ) : null;
                })()}
              </Lista>
            );
          })}
          {addonsFlat
            .filter((a) => (st.extras[a.key] ?? 0) > 0)
            .map((a) => {
              const q = st.extras[a.key];
              return (
                <li key={a.key} className={c("extra")}>
                  <span>
                    {q > 1 ? `${q}× ` : ""}
                    {a.name}
                  </span>
                  <span>{fmt(a.priceCents * q)}</span>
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
  };

  /* ---------------- TELA 01 — escolha o combo ---------------- */
  const telaInicio = () => {
    const porta = (tipo: Tipo, desc: string, serve: string) => {
      const lista = data.carnes[tipo].filter((x) => x.available);
      const aPartir = lista.length ? Math.min(...lista.map((x) => x.comboCents)) : null;
      return (
        <div className={c("porta")}>
          <div className={c("porta-foto")}>
            <span className={c("porta-icone")} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONES[tipo] }} />
            <PortaFoto url={data.portas[tipo].fotoUrl} alt={`${NOME_COMBO[tipo]} da Casa Roxa`} />
          </div>
          <div className={c("porta-corpo")}>
            <h2>{NOME_COMBO[tipo]}</h2>
            <p className={c("porta-meta")}>{desc}</p>
            <p className={c("porta-meta")}>{serve}</p>
            <p className={c("porta-preco")}>
              <b>{aPartir !== null ? `A partir de ${fmt(aPartir)}` : "Indisponível no momento"}</b>
            </p>
            <button
              type="button"
              className={c("btn", "full")}
              disabled={aPartir === null}
              onClick={() => {
                setSt((p) => ({
                  ...p,
                  atual:
                    p.atual && p.atual.tipo === tipo
                      ? p.atual
                      : { tipo, carneId: carnePadrao(tipo), escolhas: {}, reached: 1 },
                }));
                ir("carne");
              }}
            >
              Montar meu combo
            </button>
          </div>
        </div>
      );
    };
    const n = st.combos.length;
    return (
      <div className={c("shell", "no-footer")}>
        <div className={c("hero")}>
          <div className={c("logo")}>Casa Roxa Assados</div>
          <h1>Monte seu combo</h1>
          <p>Escolha a carne e cada acompanhamento. O preço vai somando na hora.</p>
        </div>
        {n > 0 && (
          <div className={c("banner-pedido")}>
            <span>
              Você já tem {n} combo{n > 1 ? "s" : ""} no pedido
            </span>
            <button type="button" className={c("link-mini")} onClick={() => ir("adicionado")}>
              Ver pedido
            </button>
          </div>
        )}
        {data.kitchen.foraDoHorario && data.kitchen.hoursText && (
          <div className={c("aviso-horario")}>
            <Svg html={ICON.relogio} />
            <div>
              Os combos saem <b>{data.kitchen.hoursText}</b>. Você pode montar agora e agendar a retirada ou entrega.
            </div>
          </div>
        )}
        <div className={c("portas")}>
          {porta("costela", "Costela assada + arroz, mandioca, farofa e maionese", "serve de 1 a 6 pessoas")}
          {porta("frango", "Frango inteiro assado + os acompanhamentos", "serve de 3 a 4 pessoas")}
        </div>
      </div>
    );
  };

  /* ---------------- TELA 02 — carne ---------------- */
  const telaCarne = (d: Draft) => {
    const lista = data.carnes[d.tipo];
    const frango = d.tipo === "frango";
    return (
      <div className={c("tem-aside")}>
        {cabecalho("carne")}
        <div className={c("layout-wide")}>
          <div className={c("shell")} style={{ padding: 0 }}>
            <h1 className={c("pergunta")}>{frango ? "Seu frango" : "Qual o tamanho da costela?"}</h1>
            <p className={c("pergunta-sub")}>
              {frango ? "Nosso frango vem inteirinho, assado na hora." : "Quanto maior a peça, mais gente serve."}
            </p>
            <ul className={c("opcoes")}>
              {lista.map((o) => (
                <li key={o.id} className={c("opcao", !o.available && "esgotado")}>
                  <input
                    type="radio"
                    name="carne"
                    id={`c-${o.id}`}
                    value={o.id}
                    checked={o.available && d.carneId === o.id}
                    disabled={!o.available}
                    onChange={() => setAtual((x) => ({ ...x, carneId: o.id }))}
                  />
                  <label htmlFor={`c-${o.id}`}>
                    <Tile url={o.imageUrl} icon={frango ? "frango" : "costela"} />
                    <span className={c("op-corpo")}>
                      {o.popular && (
                        <span className={c("selo", "selo-ambar")}>
                          <Svg html={ICON.estrela} /> Mais pedido
                        </span>
                      )}
                      <span className={c("op-nome")}>{o.name}</span>
                      {o.meta && <span className={c("op-meta")}>{o.meta}</span>}
                      <span className={c("op-preco")}>{fmt(o.priceCents)}</span>
                      {!o.available && <span className={c("tag-esgotado")}>Indisponível no momento</span>}
                    </span>
                    <span className={c("op-check")}>
                      <Svg html={ICON.check} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {resumoRecolhivel(d)}
          </div>
          {aside(d)}
        </div>
      </div>
    );
  };

  /* ---------------- TELAS 03–06 — acompanhamentos ---------------- */
  const telaLado = (d: Draft, k: SideKey) => {
    const m = META[k];
    const esc = escolhaDe(d, k);
    const carne = carneDe(d);
    const sug = carne?.sugestao[k];
    return (
      <div className={c("tem-aside")}>
        {cabecalho(k)}
        <div className={c("layout-wide")}>
          <div className={c("shell")} style={{ padding: 0 }}>
            <h1 className={c("pergunta")}>{m.pergunta}</h1>
            <p className={c("pergunta-sub")}>Deixamos a sugestão marcada. É só conferir e continuar.</p>
            {esc === "none" && (
              <div className={c("removido-aviso")}>
                <b>{m.semLabel}</b>
                <br />
                Esse item não entra no seu combo. O total já foi ajustado.
              </div>
            )}
            <ul className={c("opcoes")}>
              {data.lados[k].map((o) => (
                <li key={o.id} className={c("opcao", !o.available && "esgotado")}>
                  <input
                    type="radio"
                    name={`opt-${k}`}
                    id={`o-${k}-${o.id}`}
                    value={o.id}
                    checked={o.available && esc === o.id}
                    disabled={!o.available}
                    onChange={() => setAtual((x) => ({ ...x, escolhas: { ...x.escolhas, [k]: o.id } }))}
                  />
                  <label htmlFor={`o-${k}-${o.id}`}>
                    <Tile url={o.imageUrl} icon={k} />
                    <span className={c("op-corpo")}>
                      {o.id === sug && (
                        <span className={c("selo", "selo-ambar")}>
                          <Svg html={ICON.estrela} /> Sugerido para {carne?.label}
                        </span>
                      )}
                      <span className={c("op-nome")}>{o.name}</span>
                      {o.meta && <span className={c("op-meta")}>{o.meta}</span>}
                      <span className={c("op-preco")}>+ {fmt(o.priceCents)}</span>
                      {!o.available && <span className={c("tag-esgotado")}>Indisponível no momento</span>}
                    </span>
                    <span className={c("op-check")}>
                      <Svg html={ICON.check} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className={c("nao-quero")}>
              <button type="button" onClick={() => setAtual((x) => ({ ...x, escolhas: { ...x.escolhas, [k]: "none" } }))}>
                {m.pular}
              </button>
            </div>
            {resumoRecolhivel(d)}
          </div>
          {aside(d)}
        </div>
      </div>
    );
  };

  /* ---------------- TELA 07 — revisão ---------------- */
  const telaRevisao = (d: Draft) => {
    const completo = { ...d, reached: 5 };
    const carne = carneDe(d);
    const linhas: Array<{ key: string; step: "carne" | SideKey; nome: string; meta: string; preco: number | null; url: string | null; icon: IconKey }> = [];
    if (carne)
      linhas.push({ key: "carne", step: "carne", nome: carne.name, meta: carne.meta ?? "", preco: carne.priceCents, url: carne.imageUrl, icon: d.tipo === "frango" ? "frango" : "costela" });
    for (const k of LADOS) {
      const o = opcaoDe(k, escolhaDe(completo, k));
      if (!o) linhas.push({ key: k, step: k, nome: META[k].semLabel, meta: "removido do combo", preco: null, url: null, icon: k });
      else linhas.push({ key: k, step: k, nome: o.name, meta: o.meta ?? "", preco: o.priceCents, url: o.imageUrl, icon: k });
    }
    return (
      <div className={c("shell")}>
        <div className={c("topbar")}>
          <button type="button" className={c("btn-voltar")} onClick={() => ir("maionese")} aria-label="Voltar">
            <Svg html={ICON.voltar} />
          </button>
          <span className={c("topbar-titulo")}>{NOME_COMBO[d.tipo]} · Etapa 6 de 6</span>
        </div>
        <h1 className={c("pergunta")}>Confira seu combo</h1>
        <p className={c("pergunta-sub")}>Toque em “Alterar” pra ajustar qualquer item.</p>
        <ul className={c("rev-lista")}>
          {linhas.map((l) => (
            <li key={l.key} className={c("rev-item")}>
              <Tile url={l.url} icon={l.icon} size="rev" />
              <span className={c("rev-corpo")}>
                <span className={c("rev-nome")}>{l.nome}</span>
                {l.meta && <span className={c("rev-meta")}>{l.meta}</span>}
              </span>
              <span className={c("rev-preco")}>{l.preco === null ? "—" : fmt(l.preco)}</span>
              <button type="button" className={c("rev-alterar")} onClick={() => ir(l.step, { edit: true })}>
                Alterar
              </button>
            </li>
          ))}
        </ul>
        {(() => {
          const p = precoFinal(d);
          return (
            <div className={c("rev-total")}>
              {p.descontoCents > 0 && (
                <>
                  <div className={c("rev-sub-linha")}>
                    <span>Itens avulsos</span>
                    <span>{fmt(p.avulsoCents)}</span>
                  </div>
                  <div className={c("rev-sub-linha", "rev-desconto")}>
                    <span>Desconto do combo</span>
                    <span>− {fmt(p.descontoCents)}</span>
                  </div>
                </>
              )}
              <div className={c("rev-total-linha")}>
                <span>Total</span>
                <span className={c("v")}>{fmt(p.totalCents)}</span>
              </div>
              {p.descontoCents > 0 ? (
                <div className={c("rev-economia")}>
                  <Svg html={ICON.coracao} /> Você economiza {fmt(p.descontoCents)} comparado a comprar separado
                </div>
              ) : (
                p.comboCents !== null &&
                !p.elegivel && (
                  <div className={c("rev-dica")}>
                    Com todos os acompanhamentos, o combo com {carne?.label ?? "essa carne"} sai por{" "}
                    <b>{fmt(p.comboCents)}</b>.
                  </div>
                )
              )}
            </div>
          );
        })()}
      </div>
    );
  };

  /* ---------------- TELA 08 — combo montado + extras ---------------- */
  const telaAdicionado = () => (
    <div className={c("shell", "no-footer")}>
      <div className={c("check-grande")}>
        <Svg html={ICON.check} />
      </div>
      <h1 className={c("add-titulo")}>Combo montado!</h1>
      <p className={c("add-sub")}>
        {atual ? `Seu ${NOME_COMBO[atual.tipo]} está pronto. ` : ""}Adicione um extra ou já escolha a data.
      </p>
      {bannerAddon && (() => {
        const q = st.extras[bannerAddon.key] ?? 0;
        return (
          <div className={c("banner-sobremesa", q > 0 && "on")}>
            <div className={c("banner-arte")}>
              <div className={c("banner-fallback")}>
                <span className={c("banner-icone")} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONES.sobremesa }} />
                <span className={c("banner-chamada")}>Que tal fechar com um pudim?</span>
              </div>
              {bannerAddon.imageUrl && <PortaFoto url={bannerAddon.imageUrl} alt={bannerAddon.name} />}
              {data.bannerSobremesa?.artUrl && <PortaFoto url={data.bannerSobremesa.artUrl} alt={`${bannerAddon.name} da Casa Roxa`} />}
            </div>
            <div className={c("banner-corpo")}>
              <span className={c("refri-corpo")}>
                <span className={c("selo", "selo-ambar")}>
                  <Svg html={ICON.estrela} /> Sobremesa
                </span>
                <span className={c("op-nome")}>{bannerAddon.name}</span>
                <span className={c("op-meta")}>Inteiro, pra dividir com a família.</span>
                <span className={c("op-preco")}>+ {fmt(bannerAddon.priceCents)}</span>
              </span>
              {q > 0 ? (
                <div className={c("stepper")} role="group" aria-label={`Quantidade de ${bannerAddon.name}`}>
                  <button type="button" className={c("st-btn")} onClick={() => setExtra(bannerAddon.key, q - 1)} aria-label="Tirar um">
                    −
                  </button>
                  <span className={c("st-n")}>{q}</span>
                  <button type="button" className={c("st-btn")} onClick={() => setExtra(bannerAddon.key, q + 1)} aria-label="Adicionar mais um">
                    +
                  </button>
                </div>
              ) : (
                <button type="button" className={c("btn")} onClick={() => setExtra(bannerAddon.key, 1)}>
                  Adicionar
                </button>
              )}
            </div>
          </div>
        );
      })()}
      {resumoPedido("Resumo do pedido", { comAcoes: true })}
      <div className={c("upsell")}>
        <h2 className={c("upsell-titulo")}>Quer adicionar algo mais?</h2>
        <p className={c("upsell-sub")}>Capriche no combo, escolha uma sobremesa ou uma bebida gelada.</p>
        {data.addons
          .map((g) => ({ ...g, itens: g.itens.filter((a) => a.key !== bannerAddon?.key) }))
          .filter((g) => g.itens.length > 0)
          .map((g) => (
          <div key={g.grupo} className={c("addon-grupo")}>
            <h3>{g.grupo}</h3>
            <ul className={c("refri-lista")}>
              {g.itens.map((a: FunnelAddon) => {
                const q = st.extras[a.key] ?? 0;
                return (
                  <li key={a.key} className={c("refri-card", q > 0 && "on")}>
                    <Tile url={a.imageUrl} icon={a.icone} size="small" />
                    <span className={c("refri-corpo")}>
                      <span className={c("op-nome")}>{a.name}</span>
                      <span className={c("op-preco")}>+ {fmt(a.priceCents)}</span>
                    </span>
                    {q > 0 ? (
                      <div className={c("stepper")} role="group" aria-label={`Quantidade de ${a.name}`}>
                        <button type="button" className={c("st-btn")} onClick={() => setExtra(a.key, q - 1)} aria-label="Tirar um">
                          −
                        </button>
                        <span className={c("st-n")}>{q}</span>
                        <button type="button" className={c("st-btn")} onClick={() => setExtra(a.key, q + 1)} aria-label="Adicionar mais um">
                          +
                        </button>
                      </div>
                    ) : (
                      <button type="button" className={c("refri-add")} onClick={() => setExtra(a.key, 1)}>
                        Adicionar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className={c("acoes")}>
        <button type="button" className={c("btn", "full")} onClick={() => ir("data")}>
          Escolher data e finalizar
        </button>
        <button
          type="button"
          className={c("btn", "btn-sec", "full")}
          onClick={() => {
            setSt((p) => ({ ...p, combos: p.atual ? [...p.combos, { ...p.atual, reached: 5 }] : p.combos, atual: null }));
            ir("inicio");
          }}
        >
          Montar outro combo
        </button>
      </div>
    </div>
  );

  /* ---------------- TELA 09 — data e horário ---------------- */
  const telaData = () => (
    <div className={c("shell")}>
      <div className={c("topbar")}>
        <button type="button" className={c("btn-voltar")} onClick={() => ir("adicionado")} aria-label="Voltar">
          <Svg html={ICON.voltar} />
        </button>
        <span className={c("topbar-titulo")}>Encomenda · data e horário</span>
      </div>
      <h1 className={c("pergunta")}>Quando você quer receber?</h1>
      <p className={c("pergunta-sub")}>
        {data.kitchen.hoursText ? `Os combos saem ${data.kitchen.hoursText}. ` : ""}Escolha o dia e o horário.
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
                  value={dia.id}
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

  /* ---------------- DADOS + envio (no lugar do "Pedir pelo WhatsApp") ---------------- */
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
        <label htmlFor="mc-nome">Seu nome</label>
        <input id="mc-nome" className={c("campo-input")} autoComplete="name" value={nome} onChange={(ev) => setNome(ev.target.value)} placeholder="João da Silva" />
        {erros.nome && <span className={c("campo-erro")}>{erros.nome}</span>}
      </div>
      <div className={c("campo")}>
        <label htmlFor="mc-tel">WhatsApp (com DDD)</label>
        <input id="mc-tel" className={c("campo-input")} type="tel" inputMode="tel" autoComplete="tel" value={telefone} onChange={(ev) => setTelefone(ev.target.value)} placeholder="(14) 99999-9999" />
        {erros.telefone && <span className={c("campo-erro")}>{erros.telefone}</span>}
      </div>

      <h2 className={c("upsell-titulo")} style={{ marginTop: 24, marginBottom: 12 }}>
        Como você quer receber?
      </h2>
      <ul className={c("opcoes")}>
        {data.pickupEnabled && (
          <li className={c("opcao")}>
            <input type="radio" name="modo" id="modo-pickup" checked={!isDelivery} onChange={() => setDeliveryMode("PICKUP")} />
            <label htmlFor="modo-pickup">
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
            <input type="radio" name="modo" id="modo-delivery" checked={isDelivery} onChange={() => setDeliveryMode("DELIVERY")} />
            <label htmlFor="modo-delivery">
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
            <label htmlFor="mc-cep">CEP</label>
            <input id="mc-cep" className={c("campo-input")} inputMode="numeric" autoComplete="postal-code" value={cep} onChange={(ev) => setCep(formatCep(ev.target.value))} placeholder="17200-000" />
            {erros.cep && <span className={c("campo-erro")}>{erros.cep}</span>}
          </div>
          <div className={c("campo")}>
            <label htmlFor="mc-rua">Rua</label>
            <input id="mc-rua" className={c("campo-input")} autoComplete="address-line1" value={rua} onChange={(ev) => setRua(ev.target.value)} />
            {erros.rua && <span className={c("campo-erro")}>{erros.rua}</span>}
          </div>
          <div className={c("campos-linha")}>
            <div className={c("campo")}>
              <label htmlFor="mc-num">Número</label>
              <input id="mc-num" className={c("campo-input")} value={numero} onChange={(ev) => setNumero(ev.target.value)} />
            </div>
            <div className={c("campo")}>
              <label htmlFor="mc-bairro">Bairro</label>
              <input id="mc-bairro" className={c("campo-input")} value={bairro} onChange={(ev) => setBairro(ev.target.value)} />
              {erros.bairro && <span className={c("campo-erro")}>{erros.bairro}</span>}
            </div>
          </div>
          <div className={c("campo")}>
            <label htmlFor="mc-comp">Complemento (opcional)</label>
            <input id="mc-comp" className={c("campo-input")} value={complemento} onChange={(ev) => setComplemento(ev.target.value)} />
          </div>
          <div className={c("campo")}>
            <label htmlFor="mc-ref">Ponto de referência (opcional)</label>
            <input id="mc-ref" className={c("campo-input")} value={referencia} onChange={(ev) => setReferencia(ev.target.value)} />
          </div>
        </>
      )}

      <div className={c("campo")}>
        <label htmlFor="mc-obs">Observações (opcional)</label>
        <textarea id="mc-obs" className={c("campo-textarea")} value={obs} maxLength={200} onChange={(ev) => setObs(ev.target.value)} placeholder="Ocasião, restrições, algum pedido especial…" />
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

  /* ---------------- Rodapé (persistente → o "flash" funciona entre telas) ---------------- */
  let footer: { rot: string; cents: number; label: string; onClick: () => void; verde?: boolean; disabled?: boolean } | null = null;
  if (atual && (etapa === "carne" || LADOS.includes(etapa as SideKey))) {
    const k = etapa as "carne" | SideKey;
    footer = {
      rot: "Total do combo",
      cents: totalDraft(atual),
      label: editando ? "Salvar e voltar para a revisão" : "Continuar",
      onClick: () => {
        if (k !== "carne") {
          // garante que a escolha efetiva fique persistida (não muda se a carne mudar depois)
          const efetiva = escolhaDe(atual, k);
          setAtual((x) => (x.escolhas[k] === undefined ? { ...x, escolhas: { ...x.escolhas, [k]: efetiva } } : x));
        }
        if (editando) return ir("revisao");
        const ordem: Array<"carne" | SideKey> = ["carne", ...LADOS];
        const i = ordem.indexOf(k);
        ir(i < ordem.length - 1 ? ordem[i + 1] : "revisao");
      },
    };
  } else if (atual && etapa === "revisao") {
    footer = { rot: "Total do combo", cents: precoFinal(atual).totalCents, label: "Adicionar ao pedido", onClick: () => ir("adicionado") };
  } else if (etapa === "data" && temPedido) {
    footer = { rot: "Total", cents: pedidoCents, label: "Continuar", onClick: () => ir("dados"), disabled: !slotSel };
  } else if (etapa === "dados" && temPedido) {
    footer = { rot: "Total", cents: pedidoCents + freteCents, label: enviando ? "Enviando…" : "Enviar encomenda", onClick: enviar, verde: true, disabled: enviando };
  }

  let tela: React.ReactNode = null;
  if (etapa === "inicio") tela = telaInicio();
  else if (etapa === "carne" && atual) tela = telaCarne(atual);
  else if (LADOS.includes(etapa as SideKey) && atual) tela = telaLado(atual, etapa as SideKey);
  else if (etapa === "revisao" && atual) tela = telaRevisao(atual);
  else if (etapa === "adicionado" && temPedido) tela = telaAdicionado();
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
