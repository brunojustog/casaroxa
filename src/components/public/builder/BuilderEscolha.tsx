"use client";

/**
 * Tela de UMA decisão do funil (SLICE A do UX-RC1): lista de opções com foto,
 * selo, meta e preço + o "não quero" opcional. Serve tanto pro combo (tamanho
 * da costela, quanto de arroz…) quanto pra marmita (quero/sem) — o que muda é
 * o view-model que o funil passa, não o DOM.
 */

import { c, ICON, Svg, Tile, type IconKey } from "../encomenda/monte-ui";

export type OpcaoVM = {
  id: string;
  nome: string;
  meta?: string | null;
  /** Texto do preço já formatado ("R$ 79,90", "+ R$ 12,90") ou null. */
  precoTexto?: string | null;
  fotoUrl: string | null;
  icone: IconKey;
  /** Selo âmbar ("Mais pedido", "Sugerido para 1 kg de costela"). */
  selo?: string | null;
  indisponivel?: boolean;
};

export function BuilderEscolha({
  name,
  pergunta,
  sub,
  aviso,
  opcoes,
  valorSel,
  onSel,
  pular,
  children,
}: {
  /** Nome do grupo de radios (único por passo). */
  name: string;
  pergunta: string;
  sub?: string | null;
  /** Bloco de aviso acima da lista (ex.: "Sem arroz — o total já foi ajustado"). */
  aviso?: React.ReactNode;
  opcoes: OpcaoVM[];
  valorSel: string | null;
  onSel: (id: string) => void;
  /** Botão "Não quero X". */
  pular?: { label: string; onClick: () => void } | null;
  /** Resumo recolhível embaixo da lista. */
  children?: React.ReactNode;
}) {
  return (
    <>
      <h1 className={c("pergunta")}>{pergunta}</h1>
      {sub && <p className={c("pergunta-sub")}>{sub}</p>}
      {aviso}
      <ul className={c("opcoes")}>
        {opcoes.map((o) => (
          <li key={o.id} className={c("opcao", o.indisponivel && "esgotado")}>
            <input
              type="radio"
              name={name}
              id={`${name}-${o.id}`}
              value={o.id}
              checked={!o.indisponivel && valorSel === o.id}
              disabled={o.indisponivel}
              onChange={() => onSel(o.id)}
            />
            <label htmlFor={`${name}-${o.id}`}>
              <Tile url={o.fotoUrl} icon={o.icone} />
              <span className={c("op-corpo")}>
                {o.selo && (
                  <span className={c("selo", "selo-ambar")}>
                    <Svg html={ICON.estrela} /> {o.selo}
                  </span>
                )}
                <span className={c("op-nome")}>{o.nome}</span>
                {o.meta && <span className={c("op-meta")}>{o.meta}</span>}
                {o.precoTexto && <span className={c("op-preco")}>{o.precoTexto}</span>}
                {o.indisponivel && <span className={c("tag-esgotado")}>Indisponível no momento</span>}
              </span>
              <span className={c("op-check")}>
                <Svg html={ICON.check} />
              </span>
            </label>
          </li>
        ))}
      </ul>
      {pular && (
        <div className={c("nao-quero")}>
          <button type="button" onClick={pular.onClick}>
            {pular.label}
          </button>
        </div>
      )}
      {children}
    </>
  );
}
