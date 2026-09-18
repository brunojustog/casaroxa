import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getOrderRequestById } from "@/server/services/order-request.service";
import { lerMontagemMarmita } from "@/domain/monte-sua-marmita";
import {
  colunasDoPapel,
  formatThermalDestaque,
  formatThermalItem,
  formatThermalTexto,
  quantidadeLabel,
  type ThermalLine,
} from "@/domain/thermal-print";
import { rotuloDeComanda } from "@/domain/print-label";

export const dynamic = "force-dynamic";

// Comandos ESC/POS embutidos no texto (o agente manda os bytes crus pra
// térmica em latin1, então os controles passam intactos):
const GRANDE = "\x1d\x21\x11"; // GS ! — dobro de largura e altura
const NORMAL = "\x1d\x21\x00";

/** ThermalLine → texto com os comandos ESC/POS. O layout mora em `thermal-print`. */
function render(linhas: ThermalLine[]): string[] {
  return linhas.map((l) => (l.grande ? `${GRANDE}${l.texto}${NORMAL}` : l.texto));
}

/**
 * Comanda da COZINHA pra uma ENCOMENDA (OrderRequest) — sem preços, letra
 * grande, com a data/hora de entrega em destaque (a cozinha produz pra "quando").
 * Par do cupom da encomenda: o botão "Imprimir encomenda" manda as duas vias.
 */
export async function GET(
  httpReq: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const W = colunasDoPapel(new URL(httpReq.url).searchParams.get("w"));
  const hr = () => "-".repeat(W);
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
  L.push(...render(formatThermalDestaque({ largura: W, texto: "== COZINHA ==" })));
  L.push(...render(formatThermalDestaque({ largura: W, texto: `ENCOMENDA ER-${req.number}` })));
  L.push(...render(formatThermalDestaque({ largura: W, texto: `p/ ${quando}` })));
  L.push(
    ...render(
      formatThermalTexto(W, `${modo}${req.pickupPoint ? ` · ${req.pickupPoint.name}` : ""}`),
    ),
  );
  if (req.customerName) {
    L.push(...render(formatThermalTexto(W, `Cliente: ${req.customerName}`)));
  }
  L.push(hr());
  for (const it of req.items) {
    const name = rotuloDeComanda(it.product?.name ?? it.combo?.name ?? "Item");
    L.push(
      ...render(
        formatThermalItem({
          largura: W,
          quantidade: quantidadeLabel(Number(it.quantity)),
          nome: name,
        }),
      ),
    );
  }
  L.push(hr());
  // Monte a sua Marmita: montagem de cada marmita em letra grande (o "sem X" em destaque).
  const { montagem, resto } = lerMontagemMarmita(req.notes);
  if (montagem.length > 0) {
    L.push(...render(formatThermalDestaque({ largura: W, texto: "MONTAGEM:" })));
    for (const m of montagem) {
      L.push(...render(formatThermalDestaque({ largura: W, texto: m.titulo })));
      for (const d of m.detalhes) {
        L.push(...render(formatThermalDestaque({ largura: W, texto: d, prefixo: "  " })));
      }
    }
    L.push(hr());
  }
  if (resto) {
    const obs = resto.replace(/\s+/g, " ").trim();
    if (obs) {
      L.push(...render(formatThermalDestaque({ largura: W, texto: "OBS:" })));
      L.push(...render(formatThermalTexto(W, obs)));
      L.push(hr());
    }
  }

  return new NextResponse(L.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
