import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getSaleComprovante } from "@/server/services/sales.service";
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
 * Comanda da COZINHA — sem preços, letra grande, observações em destaque.
 * Par do cupom do entregador: o botão "Imprimir pedido" manda as duas.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const W = colunasDoPapel(new URL(req.url).searchParams.get("w"));
  const hr = () => "-".repeat(W);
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
  L.push(...render(formatThermalDestaque({ largura: W, texto: "== COZINHA ==" })));
  L.push(...render(formatThermalDestaque({ largura: W, texto: `PEDIDO #${sale.number}` })));
  L.push(
    ...render(formatThermalTexto(W, `${hora}  ·  ${modo}${quando ? `  ·  p/ ${quando}` : ""}`)),
  );
  if (sale.customerName) {
    L.push(...render(formatThermalTexto(W, `Cliente: ${sale.customerName}`)));
  }
  L.push(hr());
  for (const it of sale.items) {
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
    if (it.notes) {
      L.push(
        ...render(
          formatThermalDestaque({
            largura: W,
            texto: it.notes,
            prefixo: " >> ",
            prefixoContinuacao: "    ",
          }),
        ),
      );
    }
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
      L.push(...render(formatThermalDestaque({ largura: W, texto: "OBS:" })));
      L.push(...render(formatThermalTexto(W, obs)));
      L.push(hr());
    }
  }

  return new NextResponse(L.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
