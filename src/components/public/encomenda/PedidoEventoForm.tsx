"use client";

import { useMemo, useState } from "react";
import { MessageCircle } from "lucide-react";
import { whatsappLink } from "@/lib/whatsapp";
import { mensagemPedidoEvento, validarPedidoEvento, type PedidoEvento } from "@/domain/pedido-evento";

/**
 * Pedido maior / evento (RC3-A §10–§12).
 *
 * O primeiro release **estrutura a conversa**, não finge um CRM que não existe: o
 * sistema não tem entidade de lead/contato/oportunidade (auditado no RC3-A §10), e
 * criar uma exigiria migration — fora deste GO. Então o formulário valida, monta uma
 * mensagem legível e **o cliente decide** abrir o WhatsApp.
 *
 * `lead persistence = NOT IMPLEMENTED` — nada é gravado aqui.
 *
 * Privacidade (§12): nome, telefone e descrição NUNCA vão para o analytics. O evento
 * `pedido_evento_whatsapp` carrega só a origem.
 */
export function PedidoEventoForm({ whatsappNumber }: { whatsappNumber: string | null }) {
  const [dados, setDados] = useState<PedidoEvento>({
    nome: "",
    telefone: "",
    data: "",
    pessoas: "",
    descricao: "",
  });
  const [tentou, setTentou] = useState(false);

  const set = <K extends keyof PedidoEvento>(campo: K, valor: PedidoEvento[K]) =>
    setDados((d) => ({ ...d, [campo]: valor }));

  const erros = useMemo(() => validarPedidoEvento(dados), [dados]);
  const valido = Object.keys(erros).length === 0;
  const link = useMemo(
    () => (valido ? whatsappLink(whatsappNumber, mensagemPedidoEvento(dados)) : null),
    [valido, whatsappNumber, dados],
  );

  const campo = "w-full rounded-md border border-slate-300 px-3 py-2.5 text-base focus:border-roxa-500 focus:outline-none focus:ring-2 focus:ring-roxa-200";
  const rotulo = "block text-sm font-medium text-slate-700";
  const erro = "mt-1 block text-xs font-medium text-red-700";
  const mostrar = (k: keyof PedidoEvento) => (tentou && erros[k] ? erros[k] : null);

  return (
    <form
      className="space-y-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        setTentou(true);
        if (!valido || !link) {
          // Foca o primeiro campo com erro — o cliente não deve caçar o problema.
          const primeiro = (["nome", "telefone", "data", "pessoas", "descricao"] as const).find(
            (k) => erros[k],
          );
          if (primeiro) document.getElementById(`evento-${primeiro}`)?.focus();
          return;
        }
        window.open(link, "_blank", "noopener,noreferrer");
      }}
    >
      <div>
        <label className={rotulo} htmlFor="evento-nome">
          Seu nome
        </label>
        <input
          id="evento-nome"
          className={campo}
          value={dados.nome}
          onChange={(e) => set("nome", e.target.value)}
          autoComplete="name"
          aria-invalid={!!mostrar("nome")}
          aria-describedby={mostrar("nome") ? "evento-nome-erro" : undefined}
        />
        {mostrar("nome") && (
          <span className={erro} id="evento-nome-erro">
            {erros.nome}
          </span>
        )}
      </div>

      <div>
        <label className={rotulo} htmlFor="evento-telefone">
          WhatsApp com DDD
        </label>
        <input
          id="evento-telefone"
          className={campo}
          value={dados.telefone}
          onChange={(e) => set("telefone", e.target.value)}
          inputMode="tel"
          autoComplete="tel"
          placeholder="(14) 99999-9999"
          aria-invalid={!!mostrar("telefone")}
          aria-describedby={mostrar("telefone") ? "evento-telefone-erro" : undefined}
        />
        {mostrar("telefone") && (
          <span className={erro} id="evento-telefone-erro">
            {erros.telefone}
          </span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={rotulo} htmlFor="evento-data">
            Data pretendida
          </label>
          <input
            id="evento-data"
            type="date"
            className={campo}
            value={dados.data}
            onChange={(e) => set("data", e.target.value)}
            aria-invalid={!!mostrar("data")}
            aria-describedby={mostrar("data") ? "evento-data-erro" : undefined}
          />
          {mostrar("data") && (
            <span className={erro} id="evento-data-erro">
              {erros.data}
            </span>
          )}
        </div>
        <div>
          <label className={rotulo} htmlFor="evento-pessoas">
            Quantas pessoas (aprox.)
          </label>
          <input
            id="evento-pessoas"
            type="number"
            min={1}
            inputMode="numeric"
            className={campo}
            value={dados.pessoas}
            onChange={(e) => set("pessoas", e.target.value)}
            aria-invalid={!!mostrar("pessoas")}
            aria-describedby={mostrar("pessoas") ? "evento-pessoas-erro" : undefined}
          />
          {mostrar("pessoas") && (
            <span className={erro} id="evento-pessoas-erro">
              {erros.pessoas}
            </span>
          )}
        </div>
      </div>

      <div>
        <label className={rotulo} htmlFor="evento-descricao">
          O que você precisa
        </label>
        <textarea
          id="evento-descricao"
          className={`${campo} min-h-24`}
          value={dados.descricao}
          onChange={(e) => set("descricao", e.target.value)}
          placeholder="Ex.: almoço de aniversário, costela e frango, com acompanhamentos."
          aria-invalid={!!mostrar("descricao")}
          aria-describedby={mostrar("descricao") ? "evento-descricao-erro" : undefined}
        />
        {mostrar("descricao") && (
          <span className={erro} id="evento-descricao-erro">
            {erros.descricao}
          </span>
        )}
      </div>

      {whatsappNumber ? (
        <button
          type="submit"
          data-umami-event="pedido_evento_whatsapp"
          data-umami-event-origem="encomenda"
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-roxa-700 px-5 py-3 text-base font-semibold text-white transition hover:bg-roxa-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-roxa-700 sm:w-auto"
        >
          <MessageCircle className="h-5 w-5" aria-hidden />
          Continuar no WhatsApp
        </button>
      ) : (
        <p className="text-sm text-slate-600">
          O WhatsApp da loja não está configurado no momento — fale com a gente pelos
          contatos da página inicial.
        </p>
      )}
      <p className="text-xs text-slate-500">
        Nada é enviado automaticamente: você revisa a mensagem no WhatsApp antes de mandar.
      </p>
    </form>
  );
}
