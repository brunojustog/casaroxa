"use client";

/*
 * Monte a sua Marmita — mesmo motor e visual do Monte seu Combo (builder/ + monte-ui +
 * MonteSeuCombo.module.css).
 * Telas: mistura → arroz → maionese → mandioca → farofa (Quero / Sem) → revisão (+ quantidade) →
 * marmita montada (bebidas) → dia/horário → dados + envio.
 * Preço FECHADO por marmita: tirar acompanhamento não muda o preço; o "sem X" vai na observação
 * (sai na comanda da cozinha). Vira ENCOMENDA pra aprovação. Estado em localStorage (sem dados pessoais).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { trackLead } from "@/lib/analytics-events";
import { MARMITA_BUILDER } from "@/domain/builders";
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
import type { LadoKey, MarmitaData, MarmitaMistura } from "@/app/(site)/encomenda/marmitas/page";
import { c, fmt, ICON, Lista, Svg, Tile } from "./monte-ui";

const CONFIG = MARMITA_BUILDER;
const PASSOS = passosDeEscolha(CONFIG).map((p) => p.id);
const TOTAL_ETAPAS = totalEtapas(CONFIG);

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
const VAZIO: Salvo = { v: 1, atual: null, marmitas: [], bebidas: {}, dayId: null, slot: null };

export function MonteSuaMarmitaClient({ data }: { data: MarmitaData }) {
  const router = useRouter();
  const { etapa, editando, ir, alcancada } = useBuilderNav(CONFIG);

  const cliente = useBuilderCliente(data.pickupEnabled);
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

  /* ---------- rascunho ---------- */
  const sanitizar = useCallback(
    (salvo: Salvo): Salvo => {
      const valido = (d: Draft | null) => !!d && data.misturas.some((m) => m.id === d.misturaId && m.available);
      const bebidas: Record<string, number> = {};
      for (const [k, q] of Object.entries(salvo.bebidas ?? {})) {
        if (data.bebidas.some((b) => b.key === k) && q > 0) bebidas[k] = Math.min(20, Math.floor(q));
      }
      return {
        ...salvo,
        atual: valido(salvo.atual) ? salvo.atual : null,
        marmitas: (salvo.marmitas ?? []).filter(valido),
        bebidas,
      };
    },
    [data],
  );
  const { hyd, st, setSt, limpar } = useBuilderDraft<Salvo>(CONFIG, VAZIO, sanitizar);

  const temPedido = !!st.atual || st.marmitas.length > 0;

  // Na tela da mistura sempre existe uma marmita em montagem (mais pedida pré-marcada).
  useEffect(() => {
    if (hyd && etapa === "mistura" && !st.atual && data.misturas.some((m) => m.available)) {
      setSt((p) => (p.atual ? p : { ...p, atual: padrao() }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hyd, etapa, st.atual]);

  useGuardaDeEtapa(CONFIG, etapa, { hyd, temAtual: !!st.atual, temPedido }, ir);

  useEffect(() => {
    if (!hyd || !st.atual || alcancada <= st.atual.reached) return;
    setSt((p) => (p.atual ? { ...p, atual: { ...p.atual, reached: Math.max(p.atual.reached, alcancada) } } : p));
  }, [hyd, alcancada, st.atual, setSt]);

  if (!hyd) return <BuilderCarregando />;

  const atual: Draft | null = st.atual ? { ...st.atual, reached: Math.max(st.atual.reached, alcancada) } : null;
  const todas: Draft[] = [...st.marmitas, ...(atual ? [atual] : [])];
  const setAtual = (fn: (d: Draft) => Draft) => setSt((p) => (p.atual ? { ...p, atual: fn(p.atual) } : p));

  const valorMarmita = (d: Draft) => (misturaDe(d)?.priceCents ?? 0) * d.qtd;
  const bebidasCents = data.bebidas.reduce((a, b) => a + b.priceCents * (st.bebidas[b.key] ?? 0), 0);
  const pedidoCents = todas.reduce((a, d) => a + valorMarmita(d), 0) + bebidasCents;
  const isDelivery = cliente.isDelivery;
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
    const e = cliente.validar({
      slot: slotSel,
      mensagemSlot: `Escolha o ${data.kitchen.diaLabel} e o horário.`,
    });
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
    const notes = montarNotes({
      prefixo: "Monte sua Marmita",
      partes,
      extrasLabel: "Bebidas",
      extras: bebidasTxt,
      obs: cliente.valores.obs,
    });

    const base = { cliente: cliente.valores, slot: slotSel, notes, items };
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

  const cabecalho = (step: string) => {
    const idx = indiceProgresso(CONFIG, step);
    const anterior = escolhaAnterior(CONFIG, step);
    return (
      <BuilderCabecalho
        titulo="Monte a sua marmita"
        idx={idx}
        total={TOTAL_ETAPAS}
        passos={PASSOS}
        progressoLabel="Progresso da marmita"
        onVoltar={editando ? () => ir("revisao") : anterior ? () => ir(anterior) : null}
        ir={ir}
      />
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

  const resumoPedido = (titulo: string, opts: { comAcoes?: boolean; extraLinhas?: React.ReactNode } = {}) => (
    <BuilderResumoPedido titulo={titulo} totalCents={pedidoCents + (opts.extraLinhas ? freteCents : 0)}>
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
    </BuilderResumoPedido>
  );

  /* ---------------- 1 — mistura ---------------- */
  const telaMistura = (d: Draft | null) => {
    const opcoes: OpcaoVM[] = data.misturas.map((m) => ({
      id: m.id,
      nome: m.label,
      meta: m.meta,
      precoTexto: fmt(m.priceCents),
      fotoUrl: m.imageUrl,
      icone: m.tipo,
      selo: m.popular ? "Mais pedida" : null,
      indisponivel: !m.available,
    }));
    return (
      <BuilderPasso
        cabecalho={cabecalho("mistura")}
        aside={
          d ? (
            <BuilderAside titulo="Sua marmita" totalCents={misturaDe(d)?.priceCents ?? 0}>
              {linhasParciais(d)}
            </BuilderAside>
          ) : null
        }
      >
        <BuilderEscolha
          name="mistura"
          pergunta="Escolha sua mistura"
          sub="Marmita caprichada com arroz, maionese, mandioca com bacon e farofa."
          aviso={
            <>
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
            </>
          }
          opcoes={opcoes}
          valorSel={d?.misturaId ?? null}
          onSel={(id) => setAtual((x) => ({ ...x, misturaId: id }))}
        >
          {d && <BuilderResumoRecolhivel titulo="Sua marmita até agora">{linhasParciais(d)}</BuilderResumoRecolhivel>}
        </BuilderEscolha>
      </BuilderPasso>
    );
  };

  /* ---------------- 2–5 — acompanhamentos (Quero / Sem) ---------------- */
  const telaLado = (d: Draft, k: LadoKey) => {
    const lado = data.lados.find((l) => l.key === k)!;
    const sem = !!d.sem[k];
    const nomeMin = lado.nome.toLowerCase();
    const opcoes: OpcaoVM[] = [
      {
        id: "quero",
        nome: `Quero ${nomeMin}`,
        meta: "Incluso na marmita",
        fotoUrl: lado.fotoUrl,
        icone: lado.icone,
      },
      {
        id: "sem",
        nome: `Sem ${nomeMin}`,
        meta: `A marmita vem sem ${nomeMin}`,
        fotoUrl: data.fotoPoteVazio,
        icone: lado.icone,
      },
    ];
    return (
      <BuilderPasso
        cabecalho={cabecalho(k)}
        aside={
          <BuilderAside titulo="Sua marmita" totalCents={misturaDe(d)?.priceCents ?? 0}>
            {linhasParciais(d)}
          </BuilderAside>
        }
      >
        <BuilderEscolha
          name={`lado-${k}`}
          pergunta={PERGUNTA[k]}
          sub="Já vem na marmita, sem custo a mais. Se não quiser, é só marcar."
          opcoes={opcoes}
          valorSel={sem ? "sem" : "quero"}
          onSel={(id) => setAtual((x) => ({ ...x, sem: { ...x.sem, [k]: id === "sem" } }))}
        >
          <BuilderResumoRecolhivel titulo="Sua marmita até agora">{linhasParciais(d)}</BuilderResumoRecolhivel>
        </BuilderEscolha>
      </BuilderPasso>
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
          <span className={c("topbar-titulo")}>
            Monte a sua marmita · Etapa {TOTAL_ETAPAS} de {TOTAL_ETAPAS}
          </span>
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
            setSt((p) => ({ ...p, marmitas: p.atual ? [...p.marmitas, { ...p.atual, reached: TOTAL_ETAPAS }] : p.marmitas, atual: null }));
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
    <BuilderAgenda
      tituloTopbar="Encomenda · data e horário"
      pergunta={`Pra qual ${data.kitchen.diaLabel}?`}
      sub={`${data.kitchen.hoursText ? `As marmitas saem no ${data.kitchen.hoursText}. ` : ""}Escolha o dia e o horário.`}
      dias={dias}
      diaSel={diaSel}
      slotSel={slotSel}
      onDia={(dia) => setSt((p) => ({ ...p, dayId: dia.id, slot: dia.slots[0]?.value ?? null }))}
      onSlot={(v) => setSt((p) => ({ ...p, dayId: diaSel?.id ?? null, slot: v }))}
      onVoltar={() => ir("adicionada")}
    >
      {resumoPedido("Seu pedido")}
    </BuilderAgenda>
  );

  /* ---------------- dados + envio ---------------- */
  const telaDados = () => (
    <BuilderDados
      idPrefix="mm"
      cliente={cliente}
      pickupEnabled={data.pickupEnabled}
      deliveryEnabled={data.deliveryEnabled}
      deliveryFeeCents={data.deliveryFeeCents}
      obsPlaceholder="Algum pedido especial…"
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

  /* ---------------- rodapé ---------------- */
  let footer: BuilderFooter | null = null;
  if (atual && PASSOS.includes(etapa)) {
    footer = {
      rot: "Total da marmita",
      cents: misturaDe(atual)?.priceCents ?? 0,
      label: editando ? "Salvar e voltar para a revisão" : "Continuar",
      onClick: () => {
        if (editando) return ir("revisao");
        ir(proximaEscolha(CONFIG, etapa) ?? "revisao");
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
  else if (PASSOS.includes(etapa) && atual) tela = telaLado(atual, etapa as LadoKey);
  else if (etapa === "revisao" && atual) tela = telaRevisao(atual);
  else if (etapa === "adicionada" && temPedido) tela = telaAdicionada();
  else if (etapa === "data" && temPedido) tela = telaData();
  else if (etapa === "dados" && temPedido) tela = telaDados();

  return <BuilderShell footer={footer}>{tela}</BuilderShell>;
}
