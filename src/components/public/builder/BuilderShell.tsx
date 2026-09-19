"use client";

/**
 * Chrome compartilhado dos funis guiados (SLICE A do UX-RC1): raiz, rodapé com
 * total (e o "flash" do protótipo), cabeçalho com a trilha de progresso e o
 * cartão de resumo do pedido. Mesmo DOM/classe de antes — o visual não muda,
 * só deixou de existir em duas cópias.
 */

import { c, fmt, ICON, Svg, TotalVal } from "../encomenda/monte-ui";
import type { IrPara } from "./useBuilder";

export type BuilderFooter = {
  /** Rótulo do total ("Total do combo", "Total (3 marmitas)"). */
  rot: string;
  /** O que o cliente pagaria AGORA na configuração atual (RC3-B.1 §2). */
  cents: number;
  /** Soma a preço de tabela, quando há desconto de combo aplicado. */
  avulsoCents?: number;
  /** Quanto o desconto de combo está economizando agora. */
  economiaCents?: number;
  /** O cliente tirou um item do combo padrão → o preço virou item a item (§4). */
  avulsoPorAlteracao?: boolean;
  label: string;
  onClick: () => void;
  /** Botão verde (envio da encomenda). */
  verde?: boolean;
  disabled?: boolean;
};

export function BuilderShell({
  footer,
  children,
}: {
  footer: BuilderFooter | null;
  children: React.ReactNode;
}) {
  return (
    <div className={c("root")}>
      {children}
      {footer && (
        <div className={c("footer")}>
          <div className={c("footer-inner")}>
            <div className={c("footer-total")}>
              <div className={c("rot")}>{footer.rot}</div>
              <TotalVal cents={footer.cents} />
              {/* No rodapé (mobile-first, apertado) a prioridade é o preço final:
                  só a economia acompanha. O preço avulso fica no resumo lateral e na
                  revisão, onde há espaço (RC3-B.1 §14). */}
              {footer.economiaCents !== undefined && footer.economiaCents > 0 && (
                <div className={c("total-antes")}>
                  <b>Economia {fmt(footer.economiaCents)}</b>
                </div>
              )}
              {/* Quando a economia some porque o cliente tirou um item, a mesma linha
                  explica o número novo em vez de simplesmente desaparecer (§4). No rodapé
                  cabe só a versão curta; a frase inteira fica no resumo e na revisão. */}
              {footer.economiaCents === 0 && footer.avulsoPorAlteracao && (
                <div className={c("total-antes")}>
                  <span>Combo alterado — preços individuais</span>
                </div>
              )}
            </div>
            <button
              type="button"
              className={c("btn", footer.verde && "btn-whats")}
              onClick={footer.onClick}
              disabled={footer.disabled}
            >
              {footer.verde && <Svg html={ICON.whats} />}
              {footer.label}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Placeholder enquanto o rascunho não hidratou (evita pulo de layout). */
export function BuilderCarregando() {
  return <div className={c("root")} style={{ minHeight: "70vh" }} />;
}

/** Topbar + trilha "Etapa X de Y". Segmentos já vencidos voltam pro passo. */
export function BuilderCabecalho({
  titulo,
  idx,
  total,
  passos,
  progressoLabel,
  onVoltar,
  ir,
}: {
  titulo: string;
  /** Posição atual na trilha (1-based). */
  idx: number;
  total: number;
  /** Ids dos passos de escolha, em ordem. */
  passos: string[];
  progressoLabel: string;
  /** null = sem botão voltar (primeira etapa da marmita). */
  onVoltar: (() => void) | null;
  ir: IrPara;
}) {
  return (
    <div className={c("cabecalho")}>
      <div className={c("topbar")}>
        {onVoltar && (
          <button type="button" className={c("btn-voltar")} onClick={onVoltar} aria-label="Voltar">
            <Svg html={ICON.voltar} />
          </button>
        )}
        <span className={c("topbar-titulo")}>{titulo}</span>
      </div>
      <div className={c("progresso")}>
        <div className={c("progresso-legenda")}>
          Etapa {idx} de {total}
        </div>
        <div className={c("progresso-trilha")} role="group" aria-label={progressoLabel}>
          {passos.map((p, i) => {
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
}

/** Cartão "Resumo do pedido" / "Seu pedido": moldura + total. */
export function BuilderResumoPedido({
  titulo,
  totalCents,
  children,
}: {
  titulo: string;
  totalCents: number;
  /** Linhas do pedido (cada funil monta as suas). */
  children: React.ReactNode;
}) {
  return (
    <div className={c("add-resumo")}>
      <h3>{titulo}</h3>
      <ul>
        {children}
        <li className={c("total")}>
          <span>Total</span>
          <span>{fmt(totalCents)}</span>
        </li>
      </ul>
    </div>
  );
}

/** Moldura de um passo de escolha: cabeçalho + conteúdo + resumo lateral. */
export function BuilderPasso({
  cabecalho,
  aside,
  children,
}: {
  cabecalho: React.ReactNode;
  aside: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={c("tem-aside")}>
      {cabecalho}
      <div className={c("layout-wide")}>
        <div className={c("shell")} style={{ padding: 0 }}>
          {children}
        </div>
        {aside}
      </div>
    </div>
  );
}

/** "Seu combo até agora" — resumo parcial recolhível (mobile). */
export function BuilderResumoRecolhivel({
  titulo,
  children,
}: {
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <details className={c("resumo")}>
      <summary>
        {titulo} <Svg html={ICON.chev} className={c("chev")} />
      </summary>
      <ul className={c("resumo-lista")}>{children}</ul>
    </details>
  );
}

/** Resumo parcial fixo na lateral (desktop). */
/**
 * §4 — explicação factual de por que o total mudou quando o cliente tira um item do
 * combo padrão. Sem modal, sem alarme, sem falar em perda ou penalidade: só diz como a
 * conta passou a ser feita.
 */
export const COPY_AVULSO_POR_ALTERACAO =
  "Ao alterar os itens do combo padrão, cada produto passa a ser calculado pelo preço individual.";

export function BuilderAside({
  titulo,
  totalCents,
  avulsoCents,
  economiaCents,
  avulsoPorAlteracao,
  children,
}: {
  titulo: string;
  /** O que o cliente pagaria AGORA na configuração atual (RC3-B.1 §2). */
  totalCents: number;
  avulsoCents?: number;
  economiaCents?: number;
  /** O cliente tirou um item do combo padrão → o preço virou item a item (§4). */
  avulsoPorAlteracao?: boolean;
  children: React.ReactNode;
}) {
  return (
    <aside className={c("summary-aside")}>
      <h3>{titulo}</h3>
      <ul className={c("resumo-lista")}>
        {children}
        <li className={c("r-total")}>
          <span className={c("r-nome")}>Total</span>
          <span className={c("r-preco")}>{fmt(totalCents)}</span>
        </li>
        {economiaCents !== undefined && economiaCents > 0 && (
          <li className={c("total-antes")}>
            <span>Avulso {fmt(avulsoCents ?? 0)}</span>
            <b>Economia {fmt(economiaCents)}</b>
          </li>
        )}
        {economiaCents === 0 && avulsoPorAlteracao && (
          <li className={c("total-antes")}>
            <span>{COPY_AVULSO_POR_ALTERACAO}</span>
          </li>
        )}
      </ul>
    </aside>
  );
}
