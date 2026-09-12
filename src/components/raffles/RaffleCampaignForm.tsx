"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { RaffleCampaignStatus } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import {
  raffleCampaignFormSchema,
  type RaffleCampaignFormData,
} from "@/schemas/raffle.schema";
import {
  createRaffleCampaignAction,
  updateRaffleCampaignAction,
} from "@/server/actions/raffles";

type Mode = { type: "create" } | { type: "edit"; id: string };

export type RaffleCampaignDefaults = Partial<{
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  opensAt: Date;
  closesAt: Date;
  status: RaffleCampaignStatus;
}>;

function toLocalInput(d: Date | null | undefined): string {
  if (!d) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function slugify(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function RaffleCampaignForm({
  mode,
  defaultValues,
}: {
  mode: Mode;
  defaultValues?: RaffleCampaignDefaults;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const now = new Date();
  const inDays = (d: number) => new Date(now.getTime() + d * 24 * 60 * 60 * 1000);

  const form = useForm({
    resolver: zodResolver(raffleCampaignFormSchema),
    defaultValues: {
      name: defaultValues?.name ?? "",
      slug: defaultValues?.slug ?? "",
      description: defaultValues?.description ?? "",
      imageUrl: defaultValues?.imageUrl ?? "",
      opensAt: toLocalInput(defaultValues?.opensAt ?? now),
      closesAt: toLocalInput(defaultValues?.closesAt ?? inDays(30)),
      status: defaultValues?.status ?? "DRAFT",
    } as unknown as RaffleCampaignFormData,
  });

  const errors = form.formState.errors;

  function onNameBlur() {
    // Sugere o slug a partir do nome se ainda estiver vazio (só na criação).
    if (mode.type === "create" && !form.getValues("slug")) {
      const name = form.getValues("name");
      if (name) form.setValue("slug", slugify(String(name)));
    }
  }

  function onSubmit(values: RaffleCampaignFormData) {
    setServerError(null);
    startTransition(async () => {
      const res =
        mode.type === "create"
          ? await createRaffleCampaignAction(values)
          : await updateRaffleCampaignAction(mode.id, values);
      if (!res.ok) {
        setServerError(res.error);
        return;
      }
      router.push("/sorteios/campanhas");
      router.refresh();
    });
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
      <Field label="Nome da campanha" required error={errors.name?.message}>
        <Input {...form.register("name", { onBlur: onNameBlur })} placeholder="Natal Casa Roxa 🎄" />
      </Field>

      <Field
        label="Link (slug)"
        required
        error={errors.slug?.message}
        hint="Endereço público: /campanha/<slug>. Só minúsculas, números e hífen."
      >
        <Input {...form.register("slug")} placeholder="natal-2026" />
      </Field>

      <Field label="Descrição" hint="Aparece na landing da campanha (opcional)">
        <Textarea {...form.register("description")} rows={2} placeholder="Concorra à Leitoa de Natal e mais prêmios…" />
      </Field>

      <Field label="URL da imagem (banner)" hint="Opcional">
        <Input {...form.register("imageUrl")} placeholder="https://..." />
      </Field>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Field label="Abertura" required>
          <Input type="datetime-local" {...form.register("opensAt")} />
        </Field>
        <Field label="Encerramento" required error={errors.closesAt?.message}>
          <Input type="datetime-local" {...form.register("closesAt")} />
        </Field>
      </div>

      <Field label="Status" hint="Só campanhas Aberta/Rascunho aparecem para vincular rifas.">
        <Select {...form.register("status")}>
          <option value="DRAFT">Rascunho</option>
          <option value="OPEN">Aberta</option>
          <option value="CLOSED">Encerrada</option>
          <option value="ARCHIVED">Arquivada</option>
        </Select>
      </Field>

      {serverError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {serverError}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
        <Link
          href="/sorteios/campanhas"
          className="inline-flex h-10 items-center rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancelar
        </Link>
        <Button type="submit" disabled={isPending}>
          <Save className="h-4 w-4" />
          {isPending ? "Salvando…" : mode.type === "create" ? "Criar campanha" : "Salvar"}
        </Button>
      </div>
    </form>
  );
}
