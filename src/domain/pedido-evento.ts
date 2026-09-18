/**
 * Pedido maior / evento — validação e mensagem (PURO: sem React, sem Prisma, sem I/O).
 *
 * RC3-A §10: o sistema não tem entidade de lead/contato/oportunidade, e criar uma
 * exigiria migration — fora deste GO. Então este módulo só estrutura a conversa:
 * valida o que o cliente digitou e monta a mensagem que ELE vai revisar no WhatsApp.
 * Nada aqui persiste, nada aqui envia.
 *
 * NÃO há campo de telefone (RC3-A.1 §11): sem persistência, o telefone digitado não
 * teria consumidor nenhum — não era gravado nem enviado. E o canal É o WhatsApp, então
 * quem manda a mensagem já se identifica pelo próprio número. Pedir de novo seria
 * atrito sem função.
 */

export type PedidoEvento = {
  nome: string;
  /** `yyyy-mm-dd` do `<input type="date">`. */
  data: string;
  /** String porque vem de `<input type="number">` — pode estar vazia. */
  pessoas: string;
  descricao: string;
};

export type ErrosPedidoEvento = Partial<Record<keyof PedidoEvento, string>>;

export function validarPedidoEvento(dados: PedidoEvento): ErrosPedidoEvento {
  const e: ErrosPedidoEvento = {};
  if (dados.nome.trim().length < 2) e.nome = "Como podemos te chamar?";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dados.data)) e.data = "Escolha a data pretendida.";
  const pessoas = Number(dados.pessoas);
  if (!Number.isFinite(pessoas) || pessoas < 1) e.pessoas = "Quantas pessoas, mais ou menos?";
  if (dados.descricao.trim().length < 5) e.descricao = "Conte o que você precisa.";
  return e;
}

/** `2026-09-20` → `20/09/2026`. Entrada inválida volta como veio (quem valida é o caller). */
export function dataBR(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/**
 * Mensagem que o cliente leva pro WhatsApp. Só o que ELE escreveu — nenhum dado técnico
 * interno (id, rota, versão, origem) vai junto.
 */
export function mensagemPedidoEvento(dados: PedidoEvento): string {
  return [
    "Olá! Gostaria de fazer um pedido maior.",
    "",
    `Nome: ${dados.nome.trim()}`,
    `Data: ${dataBR(dados.data)}`,
    `Pessoas: ${Number(dados.pessoas)}`,
    `Pedido/necessidade: ${dados.descricao.trim()}`,
  ].join("\n");
}
