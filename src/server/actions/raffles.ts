"use server";

import { revalidatePath } from "next/cache";
import { RaffleStatus, RaffleCampaignStatus } from "@prisma/client";
import { raffleFormSchema, raffleCampaignFormSchema } from "@/schemas/raffle.schema";
import {
  createRaffle,
  deleteRaffle,
  drawNextPrize,
  drawNextPrizeAuditable,
  setRaffleStatus,
  updateRaffle,
  createRaffleCampaign,
  updateRaffleCampaign,
  setRaffleCampaignStatus,
  deleteRaffleCampaign,
} from "@/server/services/raffle.service";
import {
  BusinessError,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

function revalidateRaffles(id?: string) {
  revalidatePath("/sorteios");
  if (id) revalidatePath(`/sorteios/${id}`);
  // Página pública também
  revalidatePath("/sorteios");
}

export async function createRaffleAction(
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    const parsed = raffleFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    const r = await createRaffle(parsed.data);
    return { id: r.id };
  });
  if (result.ok) revalidateRaffles(result.data?.id);
  return result;
}

export async function updateRaffleAction(
  id: string,
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    const parsed = raffleFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    const r = await updateRaffle(id, parsed.data);
    return { id: r.id };
  });
  if (result.ok) revalidateRaffles(id);
  return result;
}

export async function setRaffleStatusAction(
  id: string,
  status: RaffleStatus,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    await setRaffleStatus(id, status);
  });
  if (result.ok) revalidateRaffles(id);
  return result;
}

export async function deleteRaffleAction(id: string): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    await deleteRaffle(id);
  });
  if (result.ok) revalidateRaffles();
  return result;
}

export async function drawNextPrizeAction(
  id: string,
): Promise<
  ActionResult<{
    prizePosition: number;
    prizeDescription: string;
    winnerNumber: number;
    customerName: string;
    customerPhone: string;
    isFinalPrize: boolean;
  }>
> {
  const result = await runAction(async () => {
    const user = await requireRole("ADMIN");
    const r = await drawNextPrize(id, user.id);
    return {
      prizePosition: r.prizePosition,
      prizeDescription: r.prizeDescription,
      winnerNumber: r.winnerNumber,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      isFinalPrize: r.isFinalPrize,
    };
  });
  if (result.ok) revalidateRaffles(id);
  return result;
}

// ---------- Sorteio auditável (Loteria Federal) ----------

export async function drawNextPrizeAuditableAction(
  id: string,
  input: { federalContest: string; federalPrize: string },
): Promise<
  ActionResult<{
    prizePosition: number;
    prizeDescription: string;
    winnerNumber: number;
    customerName: string;
    customerPhone: string;
    isFinalPrize: boolean;
    federalContest?: string | null;
    federalPrize?: string | null;
    baseCandidate?: number;
  }>
> {
  const result = await runAction(async () => {
    const user = await requireRole("ADMIN");
    const federalContest = String(input?.federalContest ?? "").trim();
    const federalPrize = String(input?.federalPrize ?? "").trim();
    if (!federalContest || !federalPrize) {
      throw new BusinessError("Informe o concurso e o 1º prêmio da Loteria Federal.");
    }
    const r = await drawNextPrizeAuditable(id, user.id, { federalContest, federalPrize });
    return {
      prizePosition: r.prizePosition,
      prizeDescription: r.prizeDescription,
      winnerNumber: r.winnerNumber,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      isFinalPrize: r.isFinalPrize,
      federalContest: r.federalContest,
      federalPrize: r.federalPrize,
      baseCandidate: r.baseCandidate,
    };
  });
  if (result.ok) revalidateRaffles(id);
  return result;
}

// ---------- Campanhas ----------

function revalidateCampaigns(id?: string) {
  revalidatePath("/sorteios");
  revalidatePath("/sorteios/campanhas");
  if (id) revalidatePath(`/sorteios/campanhas/${id}`);
}

export async function createRaffleCampaignAction(
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    const parsed = raffleCampaignFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    const c = await createRaffleCampaign(parsed.data);
    return { id: c.id };
  });
  if (result.ok) revalidateCampaigns(result.data?.id);
  return result;
}

export async function updateRaffleCampaignAction(
  id: string,
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    const parsed = raffleCampaignFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    const c = await updateRaffleCampaign(id, parsed.data);
    return { id: c.id };
  });
  if (result.ok) revalidateCampaigns(id);
  return result;
}

export async function setRaffleCampaignStatusAction(
  id: string,
  status: RaffleCampaignStatus,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    await setRaffleCampaignStatus(id, status);
  });
  if (result.ok) revalidateCampaigns(id);
  return result;
}

export async function deleteRaffleCampaignAction(id: string): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    await deleteRaffleCampaign(id);
  });
  if (result.ok) revalidateCampaigns();
  return result;
}
