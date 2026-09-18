"use client";

/**
 * Última tela dos funis (SLICE A do UX-RC1): dados do cliente, retirada ou
 * entrega, endereço e observações. Idêntica nos dois funis — agora existe uma
 * vez só. Nada daqui é persistido no aparelho.
 */

import { formatCep } from "@/lib/delivery-area";
import { c, fmt, ICON, Svg } from "../encomenda/monte-ui";
import type { BuilderCliente } from "./useBuilderCliente";

export function BuilderDados({
  idPrefix,
  cliente,
  pickupEnabled,
  deliveryEnabled,
  deliveryFeeCents,
  obsPlaceholder,
  onVoltar,
  erroEnvio,
  children,
}: {
  /** Prefixo dos ids dos campos ("mc" no combo, "mm" na marmita). */
  idPrefix: string;
  cliente: BuilderCliente;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryFeeCents: number;
  obsPlaceholder: string;
  onVoltar: () => void;
  erroEnvio: string | null;
  /** Resumo do pedido (cada funil monta o seu). */
  children?: React.ReactNode;
}) {
  const { valores, set, erros, isDelivery } = cliente;
  const id = (campo: string) => `${idPrefix}-${campo}`;

  return (
    <div className={c("shell")}>
      <div className={c("topbar")}>
        <button type="button" className={c("btn-voltar")} onClick={onVoltar} aria-label="Voltar">
          <Svg html={ICON.voltar} />
        </button>
        <span className={c("topbar-titulo")}>Encomenda · última etapa</span>
      </div>
      <h1 className={c("pergunta")}>Seus dados</h1>
      <p className={c("pergunta-sub")}>Pra gente confirmar sua encomenda pelo WhatsApp.</p>

      <div className={c("campo")}>
        <label htmlFor={id("nome")}>Seu nome</label>
        <input
          id={id("nome")}
          className={c("campo-input")}
          autoComplete="name"
          value={valores.nome}
          onChange={(ev) => set("nome", ev.target.value)}
          placeholder="João da Silva"
        />
        {erros.nome && <span className={c("campo-erro")}>{erros.nome}</span>}
      </div>
      <div className={c("campo")}>
        <label htmlFor={id("tel")}>WhatsApp (com DDD)</label>
        <input
          id={id("tel")}
          className={c("campo-input")}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={valores.telefone}
          onChange={(ev) => set("telefone", ev.target.value)}
          placeholder="(14) 99999-9999"
        />
        {erros.telefone && <span className={c("campo-erro")}>{erros.telefone}</span>}
      </div>

      <h2 className={c("upsell-titulo")} style={{ marginTop: 24, marginBottom: 12 }}>
        Como você quer receber?
      </h2>
      <ul className={c("opcoes")}>
        {pickupEnabled && (
          <li className={c("opcao")}>
            <input
              type="radio"
              name="modo"
              id={id("modo-pickup")}
              checked={!isDelivery}
              onChange={() => set("deliveryMode", "PICKUP")}
            />
            <label htmlFor={id("modo-pickup")}>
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
        {deliveryEnabled && (
          <li className={c("opcao")}>
            <input
              type="radio"
              name="modo"
              id={id("modo-delivery")}
              checked={isDelivery}
              onChange={() => set("deliveryMode", "DELIVERY")}
            />
            <label htmlFor={id("modo-delivery")}>
              <span className={c("op-corpo")}>
                <span className={c("op-nome")}>Entrega em Jaú</span>
                <span className={c("op-meta")}>Só para endereços de Jaú</span>
                {deliveryFeeCents > 0 && <span className={c("op-preco")}>+ {fmt(deliveryFeeCents)}</span>}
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
            <label htmlFor={id("cep")}>CEP</label>
            <input
              id={id("cep")}
              className={c("campo-input")}
              inputMode="numeric"
              autoComplete="postal-code"
              value={valores.cep}
              onChange={(ev) => set("cep", formatCep(ev.target.value))}
              placeholder="17200-000"
            />
            {erros.cep && <span className={c("campo-erro")}>{erros.cep}</span>}
          </div>
          <div className={c("campo")}>
            <label htmlFor={id("rua")}>Rua</label>
            <input
              id={id("rua")}
              className={c("campo-input")}
              autoComplete="address-line1"
              value={valores.rua}
              onChange={(ev) => set("rua", ev.target.value)}
            />
            {erros.rua && <span className={c("campo-erro")}>{erros.rua}</span>}
          </div>
          <div className={c("campos-linha")}>
            <div className={c("campo")}>
              <label htmlFor={id("num")}>Número</label>
              <input
                id={id("num")}
                className={c("campo-input")}
                value={valores.numero}
                onChange={(ev) => set("numero", ev.target.value)}
              />
            </div>
            <div className={c("campo")}>
              <label htmlFor={id("bairro")}>Bairro</label>
              <input
                id={id("bairro")}
                className={c("campo-input")}
                value={valores.bairro}
                onChange={(ev) => set("bairro", ev.target.value)}
              />
              {erros.bairro && <span className={c("campo-erro")}>{erros.bairro}</span>}
            </div>
          </div>
          <div className={c("campo")}>
            <label htmlFor={id("comp")}>Complemento (opcional)</label>
            <input
              id={id("comp")}
              className={c("campo-input")}
              value={valores.complemento}
              onChange={(ev) => set("complemento", ev.target.value)}
            />
          </div>
          <div className={c("campo")}>
            <label htmlFor={id("ref")}>Ponto de referência (opcional)</label>
            <input
              id={id("ref")}
              className={c("campo-input")}
              value={valores.referencia}
              onChange={(ev) => set("referencia", ev.target.value)}
            />
          </div>
        </>
      )}

      <div className={c("campo")}>
        <label htmlFor={id("obs")}>Observações (opcional)</label>
        <textarea
          id={id("obs")}
          className={c("campo-textarea")}
          value={valores.obs}
          maxLength={200}
          onChange={(ev) => set("obs", ev.target.value)}
          placeholder={obsPlaceholder}
        />
      </div>

      {children}
      {erros.slot && <span className={c("campo-erro")}>{erros.slot}</span>}

      <div className={c("aviso-pendente")}>
        <Svg html={ICON.relogio} />
        <div>
          Sua encomenda fica <b>pendente</b> até a Casa Roxa confirmar pelo WhatsApp. Pagamento
          combinado na retirada ou entrega.
        </div>
      </div>
      {erroEnvio && <div className={c("erro-envio")}>{erroEnvio}</div>}
    </div>
  );
}
