"use client";

/*
 * Monte seu Combo — porte fiel do protótipo `prototipos/monte-seu-combo` (combo.js/combo.css).
 * Telas: 01 escolha o combo → 02 carne → 03 arroz → 04 mandioca → 05 farofa →
 * 06 maionese → 07 revisão → 08 combo montado (extras) → 09 data → dados + envio.
 * No fim vira ENCOMENDA (fila de aprovação), com cada item como linha de produto
 * (cupom da cozinha itemizado). Estado do combo em localStorage (sem dados pessoais).
 *
 * SLICE A (UX-RC1): a máquina do funil (etapas, URL, rascunho, guardas) e as telas
 * comuns (escolha, agenda, dados, rodapé) moram no motor `components/public/builder`;
 * aqui fica só o que é do combo — preço de combo, sugestões, extras e a revisão.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { trackLead } from "@/lib/analytics-events";
import { precoCombo, carnesDaFamilia, perdeuComboPadrao, type MscTipo } from "@/domain/monte-seu-combo";
import { COMBO_BUILDER } from "@/domain/builders";
import {
  escolhaAnterior,
  indiceProgresso,
  passosDeEscolha,
  proximaEscolha,
  totalEtapas,
} from "@/domain/builder-config";
import {
  assinaturaEnvio,
  buildBuilderOrderRequestPayload,
  montarNotes,
} from "@/domain/builder-payload";
import {
  BuilderAside,
  BuilderCabecalho,
  BuilderCarregando,
  BuilderPasso,
  BuilderResumoPedido,
  BuilderResumoRecolhivel,
  BuilderShell,
  type BuilderFooter,
} from "../builder/BuilderShell";
import { BuilderEscolha, type OpcaoVM } from "../builder/BuilderEscolha";
import { BuilderAgenda } from "../builder/BuilderAgenda";
import { BuilderDados } from "../builder/BuilderDados";
import { useBuilderDraft, useBuilderNav, useGuardaDeEtapa } from "../builder/useBuilder";
import { useBuilderCliente } from "../builder/useBuilderCliente";
import type {
  FunnelAddon,
  FunnelCarne,
  FunnelData,
  FunnelOption,
  SideKey,
} from "@/app/(site)/encomenda/combos/page";
import { c, fmt, ICON, ICONES, Lista, PortaFoto, Svg, Tile, type IconKey } from "./monte-ui";

/* ---------------- Constantes do protótipo ---------------- */

const CONFIG = COMBO_BUILDER;
const ESCOLHAS = passosDeEscolha(CONFIG).map((p) => p.id);
const TOTAL_ETAPAS = totalEtapas(CONFIG);

const LADOS: SideKey[] = ["arroz", "mandioca", "farofa", "maionese"];
const META: Record<SideKey, { pergunta: string; pular: string; semLabel: string }> = {
  arroz: { pergunta: "Quanto de arroz?", pular: "Não quero arroz", semLabel: "Sem arroz" },
  mandioca: { pergunta: "Quanto de mandioca?", pular: "Não quero mandioca", semLabel: "Sem mandioca" },
  farofa: { pergunta: "Quanto de farofa?", pular: "Não quero farofa", semLabel: "Sem farofa" },
  maionese: { pergunta: "Quanto de maionese?", pular: "Não quero maionese", semLabel: "Sem maionese" },
};
/** Posição de cada acompanhamento na trilha (arroz = 2 … maionese = 5). */
const IDX_LADO = (k: SideKey) => indiceProgresso(CONFIG, k);

/** As famílias vêm da configuração de preço — uma fonte só (src/domain/monte-seu-combo). */
type Tipo = MscTipo;
/** Ordem das portas na tela 01. */
const FAMILIAS = ["costela", "frango", "coxa"] as const satisfies readonly Tipo[];
/** Ícone de cada família. A coxa é frango: reusa o mesmo desenho de coxinha. */
const ICONE_DA_FAMILIA: Record<Tipo, IconKey> = { costela: "costela", frango: "frango", coxa: "frango" };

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
const VAZIO: Salvo = { v: 2, atual: null, combos: [], extras: {}, dayId: null, slot: null };

const NOME_COMBO: Record<Tipo, string> = { costela: "Combo Costela", frango: "Combo Frango", coxa: "Combo Coxa e Sobrecoxa" };

/* ================================================================== */

export function MonteSeuComboClient({ data }: { data: FunnelData }) {
  const router = useRouter();
  const { etapa, editando, ir, alcancada, params } = useBuilderNav(CONFIG);

  const cliente = useBuilderCliente(data.pickupEnabled);
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const submissionRef = useRef<{ sig: string; key: string } | null>(null);

  /* ---------- catálogo ---------- */
  const todasCarnes = useMemo(() => FAMILIAS.flatMap((t) => data.carnes[t]), [data]);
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
  const contaStep = (d: Draft, k: SideKey) => IDX_LADO(k) <= d.reached;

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

  /**
   * O que mostrar como total durante a montagem (RC3-B.1 §2/§3).
   *
   * Antes: a soma de tabela do que já tinha sido decidido — o cliente via R$ 79,70
   * montando um combo que ele pagaria R$ 56,90, e o desconto só aparecia na revisão.
   * Agora o número grande é o EFETIVO da configuração atual, e o preço avulso vira
   * referência secundária. A conta é a MESMA do servidor: `precoCombo`, uma primitiva só.
   */
  const totalVisivel = (d: Draft) => {
    const p = precoFinal(d);
    const lados = Object.fromEntries(
      LADOS.map((k) => [k, opcaoDe(k, escolhaDe(d, k))?.name ?? null]),
    ) as Record<SideKey, string | null>;
    return {
      cents: p.totalCents,
      avulsoCents: p.avulsoCents,
      economiaCents: p.descontoCents,
      // §4: o preço virou item a item porque o cliente tirou um acompanhamento.
      avulsoPorAlteracao: perdeuComboPadrao(p, lados),
    };
  };

  const carnePadrao = (tipo: Tipo): string => {
    const lista = data.carnes[tipo].filter((x) => x.available);
    return (lista.find((x) => x.popular) ?? lista[0])?.id ?? "";
  };

  /* ---------- rascunho ---------- */
  // Descarta combos cuja carne sumiu/ficou indisponível; extras que não existem mais.
  const sanitizar = useCallback(
    (salvo: Salvo): Salvo => {
      const valido = (d: Draft | null) => !!d && todasCarnes.some((x) => x.id === d.carneId && x.available);
      const extras: Record<string, number> = {};
      for (const [k, q] of Object.entries(salvo.extras ?? {})) {
        if (addonsFlat.some((a) => a.key === k) && q > 0) extras[k] = Math.min(20, Math.floor(q));
      }
      return {
        ...salvo,
        atual: valido(salvo.atual) ? salvo.atual : null,
        combos: (salvo.combos ?? []).filter(valido),
        extras,
      };
    },
    [todasCarnes, addonsFlat],
  );
  const { hyd, st, setSt, limpar } = useBuilderDraft<Salvo>(CONFIG, VAZIO, sanitizar);

  const temPedido = !!st.atual || st.combos.length > 0;
  useGuardaDeEtapa(CONFIG, etapa, { hyd, temAtual: !!st.atual, temPedido }, ir);

  // Deep link `?combo=costela|frango` (cards da Home e do Cardápio): abre direto
  // na escolha da carne com a família certa. `replace` para o voltar do navegador
  // levar de volta à página de origem, não à vitrine do funil.
  const familiaDoLink = params.get("combo");
  useEffect(() => {
    if (!hyd || etapa !== "inicio") return;
    const tipo = (FAMILIAS as readonly string[]).includes(familiaDoLink ?? "") ? (familiaDoLink as Tipo) : null;
    if (!tipo || !data.carnes[tipo].some((c) => c.available)) return;
    setSt((p) => ({
      ...p,
      atual:
        p.atual && p.atual.tipo === tipo
          ? p.atual
          : { tipo, carneId: carnePadrao(tipo), escolhas: {}, reached: 1 },
    }));
    ir("carne", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hyd, etapa, familiaDoLink]);

  // "Alcançado": ao chegar numa etapa, o total passa a somá-la.
  useEffect(() => {
    if (!hyd || !st.atual || alcancada <= st.atual.reached) return;
    setSt((p) => (p.atual ? { ...p, atual: { ...p.atual, reached: Math.max(p.atual.reached, alcancada) } } : p));
  }, [hyd, alcancada, st.atual, setSt]);

  if (!hyd) return <BuilderCarregando />;

  const atual: Draft | null = st.atual ? { ...st.atual, reached: Math.max(st.atual.reached, alcancada) } : null;
  const todosCombos: Draft[] = [...st.combos, ...(atual ? [atual] : [])];
  const setAtual = (fn: (d: Draft) => Draft) => setSt((p) => (p.atual ? { ...p, atual: fn(p.atual) } : p));

  const extrasCents = addonsFlat.reduce((acc, a) => acc + a.priceCents * (st.extras[a.key] ?? 0), 0);
  const pedidoCents = todosCombos.reduce((acc, d) => acc + precoFinal(d).totalCents, 0) + extrasCents;
  const isDelivery = cliente.isDelivery;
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
    const e = cliente.validar({ slot: slotSel, mensagemSlot: "Escolha a data e o horário." });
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
    const items = [...qtd.entries()].map(([productId, quantity]) => ({ productId, comboId: null as null, quantity }));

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
    const notes = montarNotes({
      prefixo: "Monte seu Combo",
      partes,
      extras: extrasTxt,
      obs: cliente.valores.obs,
    });

    const base = { cliente: cliente.valores, slot: slotSel, notes, items, monteSeuCombo };
    const sig = assinaturaEnvio(base);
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
        body: JSON.stringify(buildBuilderOrderRequestPayload({ ...base, submissionId: submissionRef.current.key })),
      });
      const json = await res.json();
      if (!json.ok) {
        setErroEnvio(json.error ?? "Não foi possível enviar a encomenda. Tente de novo.");
        setEnviando(false);
        return;
      }
      trackLead("encomenda", (pedidoCents + freteCents) / 100, json.id);
      limpar();
      router.push(`/encomenda/${json.id}`);
    } catch {
      setErroEnvio("Falha de conexão. Tente novamente.");
      setEnviando(false);
    }
  }

  /* ================================================================ */
  /*  Pedaços de tela (funções que devolvem JSX — sem remontar estado) */
  /* ================================================================ */

  const cabecalho = (step: string) => {
    const idx = indiceProgresso(CONFIG, step);
    const voltar = () => {
      if (editando) ir("revisao");
      else ir(escolhaAnterior(CONFIG, step) ?? "inicio");
    };
    return (
      <BuilderCabecalho
        titulo={atual ? NOME_COMBO[atual.tipo] : ""}
        idx={idx}
        total={TOTAL_ETAPAS}
        passos={ESCOLHAS}
        progressoLabel="Progresso do combo"
        onVoltar={voltar}
        ir={ir}
      />
    );
  };

  const itensResumo = (d: Draft) =>
    linhasResumo(d).map((it, i) => (
      <li key={i}>
        <span className={c("r-nome", it.vazio && "vazio")}>{it.nome}</span>
        <span className={c("r-preco")}>{it.preco}</span>
      </li>
    ));

  const resumoPedido = (titulo: string, opts: { comAcoes?: boolean; extraLinhas?: React.ReactNode } = {}) => {
    const varios = todosCombos.length > 1;
    return (
      <BuilderResumoPedido titulo={titulo} totalCents={pedidoCents + (opts.extraLinhas ? freteCents : 0)}>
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
      </BuilderResumoPedido>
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
            <span className={c("porta-icone")} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONES[ICONE_DA_FAMILIA[tipo]] }} />
            {data.portas[tipo].fotoUrl && <PortaFoto url={data.portas[tipo].fotoUrl} alt={`${NOME_COMBO[tipo]} da Casa Roxa`} />}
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
          {porta("coxa", "Coxa e sobrecoxa assada + os acompanhamentos, do seu jeito", "monte com 4 ou 6 unidades")}
        </div>
      </div>
    );
  };

  /* ---------------- TELA 02 — carne ---------------- */
  const telaCarne = (d: Draft) => {
    const frango = d.tipo === "frango";
    const coxa = d.tipo === "coxa";
    const opcoes: OpcaoVM[] = data.carnes[d.tipo].map((o) => ({
      id: o.id,
      nome: o.name,
      meta: o.meta,
      precoTexto: fmt(o.priceCents),
      fotoUrl: o.imageUrl,
      icone: ICONE_DA_FAMILIA[d.tipo],
      selo: o.popular ? "Mais pedido" : null,
      indisponivel: !o.available,
    }));
    return (
      <BuilderPasso
        cabecalho={cabecalho("carne")}
        aside={
          <BuilderAside
            titulo="Seu combo"
            totalCents={totalVisivel(d).cents}
            avulsoCents={totalVisivel(d).avulsoCents}
            economiaCents={totalVisivel(d).economiaCents}
            avulsoPorAlteracao={totalVisivel(d).avulsoPorAlteracao}
          >
            {itensResumo(d)}
          </BuilderAside>
        }
      >
        <BuilderEscolha
          name="carne"
          pergunta={frango ? "Seu frango" : coxa ? "Quantas unidades?" : "Qual o tamanho da costela?"}
          sub={
            frango
              ? "Nosso frango vem inteirinho, assado na hora."
              : coxa
                ? "Coxa e sobrecoxa assada na brasa. Quanto maior, mais gente serve."
                : "Quanto maior a peça, mais gente serve."
          }
          opcoes={opcoes}
          valorSel={d.carneId}
          onSel={(id) => setAtual((x) => ({ ...x, carneId: id }))}
        >
          <BuilderResumoRecolhivel titulo="Seu combo até agora">{itensResumo(d)}</BuilderResumoRecolhivel>
        </BuilderEscolha>
      </BuilderPasso>
    );
  };

  /* ---------------- TELAS 03–06 — acompanhamentos ---------------- */
  const telaLado = (d: Draft, k: SideKey) => {
    const m = META[k];
    const esc = escolhaDe(d, k);
    const carne = carneDe(d);
    const sug = carne?.sugestao[k];
    const opcoes: OpcaoVM[] = data.lados[k].map((o) => ({
      id: o.id,
      nome: o.name,
      meta: o.meta,
      precoTexto: `+ ${fmt(o.priceCents)}`,
      fotoUrl: o.imageUrl,
      icone: k as IconKey,
      selo: o.id === sug ? `Sugerido para ${carne?.label ?? ""}` : null,
      indisponivel: !o.available,
    }));
    return (
      <BuilderPasso
        cabecalho={cabecalho(k)}
        aside={
          <BuilderAside
            titulo="Seu combo"
            totalCents={totalVisivel(d).cents}
            avulsoCents={totalVisivel(d).avulsoCents}
            economiaCents={totalVisivel(d).economiaCents}
            avulsoPorAlteracao={totalVisivel(d).avulsoPorAlteracao}
          >
            {itensResumo(d)}
          </BuilderAside>
        }
      >
        <BuilderEscolha
          name={`opt-${k}`}
          pergunta={m.pergunta}
          sub="Deixamos a sugestão marcada. É só conferir e continuar."
          aviso={
            esc === "none" ? (
              <div className={c("removido-aviso")}>
                <b>{m.semLabel}</b>
                <br />
                Esse item não entra no seu combo. O total já foi ajustado.
              </div>
            ) : null
          }
          opcoes={opcoes}
          valorSel={esc}
          onSel={(id) => setAtual((x) => ({ ...x, escolhas: { ...x.escolhas, [k]: id } }))}
          pular={{
            label: m.pular,
            onClick: () => setAtual((x) => ({ ...x, escolhas: { ...x.escolhas, [k]: "none" } })),
          }}
        >
          <BuilderResumoRecolhivel titulo="Seu combo até agora">{itensResumo(d)}</BuilderResumoRecolhivel>
        </BuilderEscolha>
      </BuilderPasso>
    );
  };

  /* ---------------- TELA 07 — revisão ---------------- */
  const telaRevisao = (d: Draft) => {
    const completo = { ...d, reached: 5 };
    const carne = carneDe(d);
    const linhas: Array<{ key: string; step: string; nome: string; meta: string; preco: number | null; url: string | null; icon: IconKey }> = [];
    if (carne)
      linhas.push({ key: "carne", step: "carne", nome: carne.name, meta: carne.meta ?? "", preco: carne.priceCents, url: carne.imageUrl, icon: ICONE_DA_FAMILIA[d.tipo] });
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
          <span className={c("topbar-titulo")}>
            {NOME_COMBO[d.tipo]} · Etapa {TOTAL_ETAPAS} de {TOTAL_ETAPAS}
          </span>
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
    <BuilderAgenda
      tituloTopbar="Encomenda · data e horário"
      pergunta="Quando você quer receber?"
      sub={`${data.kitchen.hoursText ? `Os combos saem ${data.kitchen.hoursText}. ` : ""}Escolha o dia e o horário.`}
      dias={dias}
      diaSel={diaSel}
      slotSel={slotSel}
      onDia={(dia) => setSt((p) => ({ ...p, dayId: dia.id, slot: dia.slots[0]?.value ?? null }))}
      onSlot={(v) => setSt((p) => ({ ...p, dayId: diaSel?.id ?? null, slot: v }))}
      onVoltar={() => ir("adicionado")}
    >
      {resumoPedido("Seu pedido")}
    </BuilderAgenda>
  );

  /* ---------------- DADOS + envio ---------------- */
  const telaDados = () => (
    <BuilderDados
      idPrefix="mc"
      cliente={cliente}
      pickupEnabled={data.pickupEnabled}
      deliveryEnabled={data.deliveryEnabled}
      deliveryFeeCents={data.deliveryFeeCents}
      obsPlaceholder="Ocasião, restrições, algum pedido especial…"
      onVoltar={() => ir("data")}
      erroEnvio={erroEnvio}
    >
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
    </BuilderDados>
  );

  /* ---------------- Rodapé (persistente → o "flash" funciona entre telas) ---------------- */
  let footer: BuilderFooter | null = null;
  if (atual && ESCOLHAS.includes(etapa)) {
    const k = etapa;
    const vis = totalVisivel(atual);
    footer = {
      rot: "Total do combo",
      cents: vis.cents,
      avulsoCents: vis.avulsoCents,
      economiaCents: vis.economiaCents,
      avulsoPorAlteracao: vis.avulsoPorAlteracao,
      label: editando ? "Salvar e voltar para a revisão" : "Continuar",
      onClick: () => {
        if (k !== "carne") {
          // garante que a escolha efetiva fique persistida (não muda se a carne mudar depois)
          const lado = k as SideKey;
          const efetiva = escolhaDe(atual, lado);
          setAtual((x) => (x.escolhas[lado] === undefined ? { ...x, escolhas: { ...x.escolhas, [lado]: efetiva } } : x));
        }
        if (editando) return ir("revisao");
        ir(proximaEscolha(CONFIG, k) ?? "revisao");
      },
    };
  } else if (atual && etapa === "revisao") {
    const vis = totalVisivel(atual);
    footer = {
      rot: "Total do combo",
      cents: vis.cents,
      avulsoCents: vis.avulsoCents,
      economiaCents: vis.economiaCents,
      avulsoPorAlteracao: vis.avulsoPorAlteracao,
      label: "Adicionar ao pedido",
      onClick: () => ir("adicionado"),
    };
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

  return <BuilderShell footer={footer}>{tela}</BuilderShell>;
}
