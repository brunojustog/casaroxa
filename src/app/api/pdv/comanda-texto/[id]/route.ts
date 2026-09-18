import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getSaleComprovante } from "@/server/services/sales.service";

export const dynamic = "force-dynamic";

// Comandos ESC/POS embutidos no texto (o agente manda os bytes crus pra
// térmica em latin1, então os controles passam intactos):
const GRANDE = "\x1d\x21\x11"; // GS ! — dobro de largura e altura
const NORMAL = "\x1d\x21\x00";
/**
 * Colunas do papel: 42 = 80 mm (impressora do caixa, padrão histórico) e
 * 32 = 58 mm (MTP-II Bluetooth da cozinha). Vem em `?w=`; fora da faixa cai no padrão.
 * Em letra grande cabe METADE das colunas — daí os cortes derivados de W.
 */
const W_PADRAO = 42;
function colunas(req: Request) {
  const w = Number(new URL(req.url).searchParams.get("w"));
  return Number.isInteger(w) && w >= 24 && w <= 48 ? w : W_PADRAO;
}

function qty(q: number) {
  return Number.isInteger(q) ? `${q}x` : `${q.toFixed(3).replace(".", ",")}kg`;
}

/**
 * Comanda da COZINHA — sem preços, letra grande, observações em destaque.
 * Par do cupom do entregador: o botão "Imprimir pedido" manda as duas.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const W = colunas(req);
  const hr = () => "-".repeat(W);
  const GRANDE_MAX = Math.floor(W / 2); // letra dobrada = metade das colunas
  const NOME_MAX = Math.max(8, GRANDE_MAX - 2); // 42 → 19 (igual ao de sempre) · 32 → 14
  const OBS_MAX = Math.max(8, GRANDE_MAX - 4); // 42 → 17 · 32 → 12
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const { id } = await params;
  const sale = await getSaleComprovante(id);
  if (!sale) return NextResponse.json({ error: "Venda não encontrada" }, { status: 404 });

  const hora = new Date(sale.occurredAt).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
  const or = sale.orderRequest;
  const modo = or
    ? or.deliveryMode === "DELIVERY"
      ? "ENTREGA"
      : "RETIRADA"
    : /Endereço:/i.test(sale.notes ?? "")
      ? "ENTREGA"
      : "BALCAO";
  const quando = or?.requestedFor
    ? new Date(or.requestedFor).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Sao_Paulo",
      })
    : null;

  const L: string[] = [];
  L.push(`${GRANDE}== COZINHA ==${NORMAL}`);
  L.push(`${GRANDE}PEDIDO #${sale.number}${NORMAL}`);
  L.push(`${hora}  ·  ${modo}${quando ? `  ·  p/ ${quando}` : ""}`);
  if (sale.customerName) L.push(`Cliente: ${sale.customerName}`.slice(0, W));
  L.push(hr());
  for (const it of sale.items) {
    const name = it.product?.name ?? it.combo?.name ?? "Item";
    L.push(`${GRANDE}${qty(Number(it.quantity))} ${name.slice(0, NOME_MAX)}${NORMAL}`);
    if (name.length > NOME_MAX) L.push(`   ${name.slice(NOME_MAX, NOME_MAX + W - 3)}`);
    if (it.notes) L.push(`${GRANDE} >> ${it.notes.slice(0, OBS_MAX)}${NORMAL}`);
  }
  L.push(hr());
  if (sale.notes) {
    // Observações do pedido (sem repetir o bloco de endereço/telefone)
    const obs = sale.notes
      .split("\n")
      .filter((l) => !/^(Telefone|Endereço|Bairro|Referência|Nome|Pagamento|Cliente):/i.test(l.trim()))
      .join(" ")
      .trim();
    if (obs) {
      L.push(`${GRANDE}OBS:${NORMAL}`);
      let line = obs;
      while (line.length > W) {
        const cut = line.lastIndexOf(" ", W);
        L.push(line.slice(0, cut > 0 ? cut : W));
        line = line.slice(cut > 0 ? cut : W).trim();
      }
      L.push(line);
      L.push(hr());
    }
  }

  return new NextResponse(L.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
