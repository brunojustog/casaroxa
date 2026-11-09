import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getOrderRequestById } from "@/server/services/order-request.service";
import { getSiteSettings } from "@/server/services/public-menu.service";

export const dynamic = "force-dynamic";

const W = 42; // colunas da Custom P3 (80mm, fonte padrão = 42 chars/linha)

function center(s: string) {
  const pad = Math.max(0, Math.floor((W - s.length) / 2));
  return " ".repeat(pad) + s;
}
function row(left: string, right: string) {
  const space = Math.max(1, W - left.length - right.length);
  return left + " ".repeat(space) + right;
}
function hr() {
  return "-".repeat(W);
}
function brl(v: number) {
  return v.toFixed(2).replace(".", ",");
}
function qty(q: number) {
  return Number.isInteger(q) ? `${q}x` : `${q.toFixed(3).replace(".", ",")}kg`;
}

/**
 * Cupom da ENCOMENDA (OrderRequest) em texto puro (42 colunas) — via do
 * cliente/entregador, com preços, endereço, sinal e o que falta cobrar.
 * Consumido pelo agente de impressão local do caixa.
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
  const [req, settings] = await Promise.all([
    getOrderRequestById(id),
    getSiteSettings(),
  ]);
  if (!req) {
    return NextResponse.json({ error: "Encomenda não encontrada" }, { status: 404 });
  }

  let total = 0;
  let descontoCombo = 0;
  for (const it of req.items) {
    total += Number(it.quantity) * Number(it.unitPriceSnapshot);
    if (it.listPriceSnapshot != null) {
      descontoCombo +=
        Number(it.quantity) * (Number(it.listPriceSnapshot) - Number(it.unitPriceSnapshot));
    }
  }
  const sinal = req.depositRequiredCents ? req.depositRequiredCents / 100 : 0;
  const sinalPago = !!req.depositPaidAt && sinal > 0;
  const falta = sinalPago ? Math.max(0, total - sinal) : total;

  const quando = new Date(req.requestedFor).toLocaleString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });

  const L: string[] = [];
  L.push(center("CASA ROXA ASSADOS"));
  L.push(center(settings.address ?? "R. Quintino Bocaiuva, 1226"));
  L.push(center(settings.addressNeighborhood ?? "Vila Nova - Jau/SP"));
  L.push(hr());
  L.push(`ENCOMENDA ER-${req.number}`);
  L.push(`Para: ${quando}`.slice(0, W));
  if (req.customerName) L.push(`Cliente: ${req.customerName}`.slice(0, W));

  const wrap = (prefix: string, text: string) => {
    let line = prefix + text;
    while (line.length > W) {
      const cut = line.lastIndexOf(" ", W);
      const at = cut > prefix.length ? cut : W;
      L.push(line.slice(0, at));
      line = "  " + line.slice(at).trim();
    }
    L.push(line);
  };
  if (req.customerPhone) L.push(`Fone: ${req.customerPhone}`.slice(0, W));

  if (req.pickupPoint) {
    wrap("Retirada: ", req.pickupPoint.name);
    if (req.pickupPoint.schedule) wrap("Horario: ", req.pickupPoint.schedule);
  } else if (req.deliveryMode === "DELIVERY" && req.address) {
    const addr = [
      req.address,
      req.addressNumber ? `nº ${req.addressNumber}` : null,
      req.addressComplement,
    ]
      .filter(Boolean)
      .join(", ");
    wrap("Entrega: ", addr);
    if (req.neighborhood) wrap("Bairro: ", req.neighborhood);
    if (req.reference) wrap("Ref: ", req.reference);
  } else {
    L.push("Retirada no local");
  }
  L.push(hr());
  for (const it of req.items) {
    const name = it.product?.name ?? it.combo?.name ?? "Item";
    const q = qty(Number(it.quantity));
    const price = brl(Number(it.quantity) * Number(it.listPriceSnapshot ?? it.unitPriceSnapshot));
    const label = `${q} ${name}`;
    if (label.length + price.length + 1 <= W) {
      L.push(row(label, price));
    } else {
      L.push(label.slice(0, W));
      L.push(row("", price));
    }
  }
  L.push(hr());
  if (descontoCombo > 0.009) {
    L.push(row("Desconto do combo", `- R$ ${brl(descontoCombo)}`));
  }
  L.push(row("TOTAL", `R$ ${brl(total)}`));
  if (sinalPago) {
    L.push(row("Sinal pago", `- R$ ${brl(sinal)}`));
  }

  // Instrução de cobrança em destaque (o que falta receber na retirada/entrega)
  L.push(hr());
  L.push(
    center(
      falta > 0.009
        ? `>>> COBRAR R$ ${brl(falta)} ${req.deliveryMode === "DELIVERY" ? "NA ENTREGA" : "NA RETIRADA"} <<<`
        : ">>> ENCOMENDA JA PAGA <<<",
    ),
  );
  L.push(hr());
  if (req.notes) {
    wrap("Obs: ", req.notes.replace(/\s+/g, " ").trim());
    L.push(hr());
  }
  L.push(center("*** SEM VALOR FISCAL ***"));
  L.push(center("Obrigado! Volte sempre <3"));
  L.push("");
  // Mesmo convite do cupom de venda. Duas linhas porque "Entre no nosso grupo:
  // casaroxa.com.br/grupo" da 43 colunas e o papel tem 42 — numa linha so, o endereco
  // sairia cortado justamente no fim, que e a parte que a pessoa precisa digitar.
  L.push(center("Entre no nosso grupo:"));
  L.push(center("casaroxa.com.br/grupo"));

  return new NextResponse(L.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
