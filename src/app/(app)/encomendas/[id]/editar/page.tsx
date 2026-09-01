import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import {
  OrderRequestForm,
  type OrderRequestFormInitial,
} from "@/components/order-requests/OrderRequestForm";
import { getOrderRequestById } from "@/server/services/order-request.service";
import { prisma } from "@/lib/prisma";
import { auth } from "@/server/auth";

export const dynamic = "force-dynamic";

/** Date -> "YYYY-MM-DDTHH:mm" no fuso de Brasília (pro input datetime-local). */
function toBrtInput(d: Date): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export default async function EditarEncomendaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // UX-RBAC-01 (doc 92): OPERADOR pode editar encomenda PENDENTE (regra PENDENTE abaixo mantida).

  const { id } = await params;
  const [req, products, combos] = await Promise.all([
    getOrderRequestById(id),
    prisma.product.findMany({
      where: { active: true, salePrice: { gt: 0 } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, salePrice: true },
    }),
    prisma.combo.findMany({
      where: { active: true, salePrice: { gt: 0 } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, salePrice: true },
    }),
  ]);

  if (!req) notFound();
  // Editar só antes de aprovar (depois já existe Sale vinculada).
  if (req.status !== "PENDENTE") redirect(`/encomendas/${id}`);

  // A taxa de entrega é um item auto-gerado — não entra na edição
  // (é recriada no save se a modalidade continuar DELIVERY).
  const editableItems = req.items
    .filter((it) => !(it.product?.name ?? "").startsWith("Taxa de Entrega"))
    .map((it) => ({
      productId: it.productId,
      comboId: it.comboId,
      quantity: Number(it.quantity),
    }));

  const initial: OrderRequestFormInitial = {
    customerName: req.customerName,
    customerPhone: req.customerPhone,
    requestedFor: toBrtInput(req.requestedFor),
    deliveryMode: req.deliveryMode,
    address: req.address ?? "",
    addressNumber: req.addressNumber ?? "",
    addressComplement: req.addressComplement ?? "",
    neighborhood: req.neighborhood ?? "",
    reference: req.reference ?? "",
    notes: req.notes ?? "",
    items: editableItems.length
      ? editableItems
      : [{ productId: null, comboId: null, quantity: 1 }],
  };

  return (
    <div className="space-y-5">
      <Link
        href={`/encomendas/${id}`}
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
      >
        <ChevronLeft className="h-3 w-3" /> Voltar para a encomenda
      </Link>

      <PageHeader
        title={`Editar encomenda ER-${req.number}`}
        description="Ajuste cliente, data, modalidade e itens antes de aprovar."
      />

      <Card>
        <CardContent className="p-6">
          <OrderRequestForm
            editId={id}
            initial={initial}
            catalog={{
              products: products.map((p) => ({
                id: p.id,
                name: p.name,
                salePrice: Number(p.salePrice ?? 0),
              })),
              combos: combos.map((c) => ({
                id: c.id,
                name: c.name,
                salePrice: Number(c.salePrice ?? 0),
              })),
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
