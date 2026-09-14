import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getOrderRequestById } from "@/server/services/order-request.service";
import { lerMontagemMarmita } from "@/domain/monte-sua-marmita";

export const dynamic = "force-dynamic";

// Comandos ESC/POS embutidos no texto (o agente manda os bytes crus pra
// térmica em latin1, então os controles passam intactos):
const GRANDE = "\x1d\x21\x11"; // GS ! — dobro de largura e altura
const NORMAL = "\x1d\x21\x00";
const W = 42;
const hr = () => "-".repeat(W);

function qty(q: number) {
  return Number.isInteger(q) ? `${q}x` : `${q.toFixed(3).replace(".", ",")}kg`;
}

/**
 * Comanda da COZINHA pra uma ENCOMENDA (OrderRequest) — sem preços, letra
 * grande, com a data/hora de entrega em destaque (a cozinha produz pra "quando").
 * Par do cupom da encomenda: o botão "Imprimir encomenda" manda as duas vias.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const { id } = await params;
  const req = await getOrderRequestById(id);
  if (!req) {
    return NextResponse.json({ error: "Encomenda não encontrada" }, { status: 404 });
  }

  const modo = req.pickupPoint
    ? "PONTO"
    : req.deliveryMode === "DELIVERY"
      ? "ENTREGA"
      : "RETIRADA";
  const quando = new Date(req.requestedFor).toLocaleString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });

  const L: string[] = [];
  L.push(`${GRANDE}== COZINHA ==${NORMAL}`);
  L.push(`${GRANDE}ENCOMENDA ER-${req.number}${NORMAL}`);
  L.push(`${GRANDE}p/ ${quando}${NORMAL}`);
  L.push(`${modo}${req.pickupPoint ? ` · ${req.pickupPoint.name}` : ""}`.slice(0, W));
  if (req.customerName) L.push(`Cliente: ${req.customerName}`.slice(0, W));
  L.push(hr());
  for (const it of req.items) {
    const name = it.product?.name ?? it.combo?.name ?? "Item";
    L.push(`${GRANDE}${qty(Number(it.quantity))} ${name.slice(0, 19)}${NORMAL}`);
    if (name.length > 19) L.push(`   ${name.slice(19, 19 + W - 3)}`);
  }
  L.push(hr());
  // Monte a sua Marmita: montagem de cada marmita em letra grande (o "sem X" em destaque).
  const { montagem, resto } = lerMontagemMarmita(req.notes);
  if (montagem.length > 0) {
    L.push(`${GRANDE}MONTAGEM:${NORMAL}`);
    for (const m of montagem) {
      L.push(`${GRANDE}${m.titulo.slice(0, 21)}${NORMAL}`);
      for (const d of m.detalhes) L.push(`${GRANDE}  ${d.slice(0, 19)}${NORMAL}`);
    }
    L.push(hr());
  }
  if (resto) {
    const obs = resto.replace(/\s+/g, " ").trim();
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
