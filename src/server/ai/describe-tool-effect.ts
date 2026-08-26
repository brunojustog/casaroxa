/**
 * AI-02 — descrição humana do efeito CONCRETO de uma tool destrutiva.
 *
 * Alimenta o `summary` da `AiActionApproval` mostrado na fila `/aprovacoes-ia`.
 * Requisito: não mostrar "confirmar ação?" — mostrar recurso, valor atual,
 * valor novo e a consequência relevante. Lê o estado atual do recurso.
 *
 * Defensivo: se o recurso não for encontrado, cai num resumo genérico com os
 * argumentos — a aprovação ainda revalida tudo na execução.
 */
import { prisma } from "@/lib/prisma";
import { formatBRL } from "@/lib/format";

type Args = Record<string, unknown>;

const s = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const n = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

async function saleLabel(args: Args): Promise<string> {
  const where = s(args.saleId)
    ? { id: s(args.saleId) }
    : typeof args.saleNumber === "number"
      ? { number: args.saleNumber as number }
      : null;
  if (!where) return "venda (não identificada)";
  const sale = await prisma.sale.findUnique({
    where: where as never,
    select: { number: true, status: true, totalRevenue: true, customerName: true },
  });
  if (!sale) return "venda (não encontrada)";
  return `venda #${sale.number} (${formatBRL(sale.totalRevenue)}${sale.customerName ? `, ${sale.customerName}` : ""}, status ${sale.status})`;
}

/**
 * Retorna um resumo humano do efeito. Nunca lança (erros viram resumo genérico).
 */
export async function describeToolEffect(toolName: string, args: Args): Promise<string> {
  try {
    switch (toolName) {
      case "cancel_sale": {
        const label = await saleLabel(args);
        const reason = s(args.reason);
        return `Cancelar ${label}. Consequência: marca CANCELADA e, se estava concluída, reverte o estoque (AJUSTE).${reason ? ` Motivo: "${reason}".` : ""}`;
      }
      case "register_stock_movement": {
        const ing = s(args.ingredientId)
          ? await prisma.ingredient.findUnique({ where: { id: s(args.ingredientId) }, select: { name: true } })
          : s(args.name)
            ? await prisma.ingredient.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true } })
            : null;
        const type = s(args.type) ?? "?";
        return `Registrar movimento de estoque ${type} de ${n(args.quantity) ?? "?"} em "${ing?.name ?? s(args.name) ?? "ingrediente"}". Consequência: altera o saldo do ingrediente.`;
      }
      case "update_product_price": {
        const prod = s(args.productId)
          ? await prisma.product.findUnique({ where: { id: s(args.productId) }, select: { name: true, salePrice: true } })
          : s(args.name)
            ? await prisma.product.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, salePrice: true } })
            : null;
        const nv = n(args.salePrice);
        return `Alterar preço do produto "${prod?.name ?? s(args.name) ?? "?"}": ${prod ? formatBRL(prod.salePrice ?? 0) : "?"} → ${nv !== undefined ? formatBRL(nv) : "?"}. Consequência: recalcula combos que usam este produto.`;
      }
      case "set_product_active": {
        const prod = s(args.productId)
          ? await prisma.product.findUnique({ where: { id: s(args.productId) }, select: { name: true, active: true } })
          : s(args.name)
            ? await prisma.product.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, active: true } })
            : null;
        const to = args.active === true ? "ATIVAR" : "DESATIVAR";
        return `${to} o produto "${prod?.name ?? s(args.name) ?? "?"}"${prod ? ` (hoje: ${prod.active ? "ativo" : "inativo"})` : ""}. Consequência: ${args.active === true ? "volta a aparecer nas listagens/cardápio" : "some das listagens/cardápio"}.`;
      }
      case "update_combo_price": {
        const combo = s(args.comboId)
          ? await prisma.combo.findUnique({ where: { id: s(args.comboId) }, select: { name: true, salePrice: true } })
          : s(args.name)
            ? await prisma.combo.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, salePrice: true } })
            : null;
        const nv = n(args.salePrice);
        return `Alterar preço do combo "${combo?.name ?? s(args.name) ?? "?"}": ${combo ? formatBRL(combo.salePrice ?? 0) : "?"} → ${nv !== undefined ? formatBRL(nv) : "?"}.`;
      }
      case "set_combo_active": {
        const combo = s(args.comboId)
          ? await prisma.combo.findUnique({ where: { id: s(args.comboId) }, select: { name: true, active: true } })
          : s(args.name)
            ? await prisma.combo.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, active: true } })
            : null;
        const to = args.active === true ? "ATIVAR" : "DESATIVAR";
        return `${to} o combo "${combo?.name ?? s(args.name) ?? "?"}"${combo ? ` (hoje: ${combo.active ? "ativo" : "inativo"})` : ""}.`;
      }
      case "update_ingredient_cost": {
        const ing = s(args.ingredientId)
          ? await prisma.ingredient.findUnique({ where: { id: s(args.ingredientId) }, select: { name: true, unitCost: true } })
          : s(args.name)
            ? await prisma.ingredient.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, unitCost: true } })
            : null;
        const nv = n(args.unitCost);
        return `Alterar custo do ingrediente "${ing?.name ?? s(args.name) ?? "?"}": ${ing ? formatBRL(ing.unitCost ?? 0) : "?"} → ${nv !== undefined ? formatBRL(nv) : "?"}. Consequência: dispara a cascata de custo em fichas, produtos e combos.`;
      }
      case "set_ingredient_active": {
        const ing = s(args.ingredientId)
          ? await prisma.ingredient.findUnique({ where: { id: s(args.ingredientId) }, select: { name: true, active: true } })
          : s(args.name)
            ? await prisma.ingredient.findFirst({ where: { name: { equals: s(args.name), mode: "insensitive" } }, select: { name: true, active: true } })
            : null;
        const to = args.active === true ? "ATIVAR" : "DESATIVAR";
        return `${to} o ingrediente "${ing?.name ?? s(args.name) ?? "?"}"${ing ? ` (hoje: ${ing.active ? "ativo" : "inativo"})` : ""}.`;
      }
      case "send_whatsapp_message": {
        const cust = s(args.customerId)
          ? await prisma.customer.findUnique({ where: { id: s(args.customerId) }, select: { name: true, phone: true } })
          : null;
        const msg = s(args.message) ?? "";
        const preview = msg.length > 120 ? `${msg.slice(0, 120)}…` : msg;
        return `Enviar WhatsApp para ${cust?.name ?? s(args.customerName) ?? "cliente"} (${cust?.phone ?? s(args.phone) ?? "?"}). Mensagem: "${preview}". Consequência: envio externo em nome da loja.`;
      }
      case "draw_raffle": {
        const raffle = s(args.raffleId)
          ? await prisma.raffle.findUnique({ where: { id: s(args.raffleId) }, select: { name: true, status: true } })
          : null;
        return `Sortear a rifa "${raffle?.name ?? "?"}"${raffle ? ` (status ${raffle.status})` : ""}. Consequência: escolhe o vencedor — IRREVERSÍVEL.`;
      }
      default:
        return `Executar a ação "${toolName}" com os argumentos propostos.`;
    }
  } catch {
    return `Executar a ação destrutiva "${toolName}" com os argumentos propostos.`;
  }
}
