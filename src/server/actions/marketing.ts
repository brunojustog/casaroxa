"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { auth } from "@/server/auth";
import {
  marketingSpendSchema,
  removerGastoSchema,
} from "@/schemas/marketing.schema";
import {
  BusinessError,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

function revalidarMarketing() {
  revalidatePath("/marketing");
  revalidatePath("/marketing/lancamentos");
}

/**
 * Grava (ou atualiza) o gasto de um dia numa campanha.
 *
 * O unique (date, platform, campaign) é de propósito: relançar o mesmo dia SUBSTITUI o
 * valor em vez de somar. O Bruno lança uma vez por semana olhando o painel do Meta; se
 * ele conferir e relançar, tem que corrigir, não duplicar.
 */
export async function salvarGastoMidiaAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    await requireRole("ADMIN");
    const parsed = marketingSpendSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.issues[0]?.message ?? "Dados inválidos no lançamento.",
      );
    }
    const d = parsed.data;
    const session = await auth();

    // @db.Date guarda só a data; construir em UTC evita o dia andar por causa do fuso.
    const [a, m, dd] = d.date.split("-").map(Number);
    const data = new Date(Date.UTC(a, m - 1, dd));

    const salvo = await prisma.marketingSpend.upsert({
      where: {
        date_platform_campaign: {
          date: data,
          platform: d.platform,
          campaign: d.campaign,
        },
      },
      create: {
        date: data,
        platform: d.platform,
        campaign: d.campaign,
        spend: d.spend.toFixed(2),
        results: d.results ?? null,
        resultType: d.resultType ?? null,
        notes: d.notes ?? null,
        createdById: session?.user?.id ?? null,
      },
      update: {
        spend: d.spend.toFixed(2),
        results: d.results ?? null,
        resultType: d.resultType ?? null,
        notes: d.notes ?? null,
      },
      select: { id: true },
    });

    revalidarMarketing();
    return { id: salvo.id };
  });
}

export async function removerGastoMidiaAction(raw: unknown): Promise<ActionResult<null>> {
  return runAction(async () => {
    await requireRole("ADMIN");
    const parsed = removerGastoSchema.safeParse(raw);
    if (!parsed.success) throw new BusinessError("Lançamento inválido.");

    await prisma.marketingSpend.delete({ where: { id: parsed.data.id } }).catch(() => {
      throw new BusinessError("Esse lançamento já não existe.");
    });

    revalidarMarketing();
    return null;
  });
}
