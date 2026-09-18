"use client";

/**
 * Tela de dia e horário da cozinha (SLICE A do UX-RC1) — compartilhada pelos
 * funis. Os dias e os horários vêm do servidor (`generateKitchenDays`); aqui só
 * se escolhe. O servidor revalida o slot no envio.
 */

import { c, ICON, Svg } from "../encomenda/monte-ui";

export type AgendaDia = {
  id: string;
  label: string;
  meta: string | null;
  slots: Array<{ value: string; label: string }>;
};

export function BuilderAgenda({
  tituloTopbar,
  pergunta,
  sub,
  dias,
  diaSel,
  slotSel,
  onDia,
  onSlot,
  onVoltar,
  children,
}: {
  tituloTopbar: string;
  pergunta: string;
  sub: string;
  dias: AgendaDia[];
  diaSel: AgendaDia | undefined;
  slotSel: string | null;
  onDia: (dia: AgendaDia) => void;
  onSlot: (valor: string) => void;
  onVoltar: () => void;
  /** Resumo do pedido embaixo. */
  children?: React.ReactNode;
}) {
  return (
    <div className={c("shell")}>
      <div className={c("topbar")}>
        <button type="button" className={c("btn-voltar")} onClick={onVoltar} aria-label="Voltar">
          <Svg html={ICON.voltar} />
        </button>
        <span className={c("topbar-titulo")}>{tituloTopbar}</span>
      </div>
      <h1 className={c("pergunta")}>{pergunta}</h1>
      <p className={c("pergunta-sub")}>{sub}</p>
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
                  onChange={() => onDia(dia)}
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
              onChange={(ev) => onSlot(ev.target.value)}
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
      {children}
    </div>
  );
}
