"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import {
  enumOptions,
  PRODUCT_CATEGORY_LABEL,
  PRODUCT_STATUS_LABEL,
  PRODUCT_TYPE_LABEL,
} from "@/lib/enums";
import { productFormSchema, type ProductFormData } from "@/schemas/product.schema";
import {
  createProductAction,
  updateProductAction,
} from "@/server/actions/products";
import { AiDescriptionButton } from "@/components/ai/AiDescriptionButton";
import { ImageUploadField } from "@/components/admin/upload/ImageUploadField";
import { GalleryUploadField } from "@/components/admin/upload/GalleryUploadField";
import type {
  ProductCategory,
  ProductStatus,
  ProductType,
} from "@prisma/client";

const CATEGORIES = enumOptions(PRODUCT_CATEGORY_LABEL);
const TYPES = enumOptions(PRODUCT_TYPE_LABEL);
const STATUSES = enumOptions(PRODUCT_STATUS_LABEL);

type Mode = { type: "create" } | { type: "edit"; id: string };

type FormShape = {
  name: string;
  category: ProductCategory;
  type: ProductType;
  subcategory: string;
  portionLabel: string;
  salePrice: number | string;
  /** percent input, 0..100 — schema converte para fração */
  targetCmv: number | string;
  description: string;
  notes: string;
  status: ProductStatus;
  active: boolean;
  imageUrl: string;
  showInMenu: boolean;
  requiresKitchen: boolean;
  ingredientsPublic: string;
  /** Multi-linha: 1 URL por linha. Schema converte em array. */
  gallery: string;
  youtubeUrl: string;
  /** Código do item na balança Toledo (6 dígitos, vazio = não vai pra balança). */
  scaleCode: string;
  /** Nome curto pra etiqueta (máx. 20 chars). Vazio = usa o nome do produto. */
  scaleName: string;
  scaleValidityDays: number | string;
  /** Código de barras de fábrica (EAN) — bipável no PDV. */
  barcode: string;
  /** NCM (8 díg.) — classificação fiscal. Vazio = padrão das configurações. */
  ncm: string;
  /** CEST (7 díg.) — só com substituição tributária. */
  cest: string;
  /** CFOP (4 díg.). Vazio = padrão. */
  cfop: string;
};

export type ProductFormDefaults = Partial<{
  name: string;
  category: ProductCategory;
  type: ProductType;
  subcategory: string | null;
  portionLabel: string | null;
  salePrice: number | null;
  /** Já em fração (0..1). O form converte para percent na exibição. */
  targetCmv: number | null;
  description: string | null;
  notes: string | null;
  status: ProductStatus;
  active: boolean;
  imageUrl: string | null;
  showInMenu: boolean;
  requiresKitchen: boolean;
  ingredientsPublic: string | null;
  gallery: string[] | null;
  youtubeUrl: string | null;
  scaleCode: string | null;
  scaleName: string | null;
  scaleValidityDays: number | null;
  barcode: string | null;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
}>;

const EMPTY: FormShape = {
  name: "",
  category: "FRANGO",
  type: "SIMPLES",
  subcategory: "",
  portionLabel: "",
  salePrice: "",
  targetCmv: "",
  description: "",
  notes: "",
  status: "ATIVO",
  active: true,
  imageUrl: "",
  showInMenu: false,
  requiresKitchen: true,
  ingredientsPublic: "",
  gallery: "",
  youtubeUrl: "",
  scaleCode: "",
  scaleName: "",
  scaleValidityDays: "",
  barcode: "",
  ncm: "",
  cest: "",
  cfop: "",
};

function toFormShape(d: ProductFormDefaults | undefined): FormShape {
  return {
    name: d?.name ?? EMPTY.name,
    category: d?.category ?? EMPTY.category,
    type: d?.type ?? EMPTY.type,
    subcategory: d?.subcategory ?? "",
    portionLabel: d?.portionLabel ?? "",
    salePrice: d?.salePrice ?? "",
    targetCmv: d?.targetCmv != null ? Number((d.targetCmv * 100).toFixed(2)) : "",
    description: d?.description ?? "",
    notes: d?.notes ?? "",
    status: d?.status ?? EMPTY.status,
    active: d?.active ?? true,
    imageUrl: d?.imageUrl ?? "",
    showInMenu: d?.showInMenu ?? false,
    requiresKitchen: d?.requiresKitchen ?? true,
    ingredientsPublic: d?.ingredientsPublic ?? "",
    gallery: Array.isArray(d?.gallery) ? d.gallery.join("\n") : "",
    youtubeUrl: d?.youtubeUrl ?? "",
    scaleCode: d?.scaleCode ?? "",
    scaleName: d?.scaleName ?? "",
    scaleValidityDays: d?.scaleValidityDays ?? "",
    barcode: d?.barcode ?? "",
    ncm: d?.ncm ?? "",
    cest: d?.cest ?? "",
    cfop: d?.cfop ?? "",
  };
}

export function ProductForm({
  mode,
  subcategoryOptions = [],
  defaultValues,
}: {
  mode: Mode;
  /** Fase E — subcategorias existentes para reuso (datalist). */
  subcategoryOptions?: string[];
  defaultValues?: ProductFormDefaults;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(productFormSchema),
    defaultValues: toFormShape(defaultValues) as unknown as ProductFormData,
  });

  const errors = form.formState.errors;

  function onSubmit(values: ProductFormData) {
    setServerError(null);
    startTransition(async () => {
      const res =
        mode.type === "create"
          ? await createProductAction(values)
          : await updateProductAction(mode.id, values);
      if (!res.ok) {
        setServerError(res.error);
        return;
      }
      router.push("/produtos");
      router.refresh();
    });
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field
          label="Nome do produto"
          htmlFor="name"
          required
          error={errors.name?.message}
          className="md:col-span-2"
        >
          <Input id="name" {...form.register("name")} placeholder="Ex.: Frango Assado Inteiro" />
        </Field>
        <Field
          label="Porção / rendimento"
          htmlFor="portionLabel"
          hint='Ex.: "1 unidade", "500g", "1 porção"'
        >
          <Input id="portionLabel" {...form.register("portionLabel")} />
        </Field>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field label="Categoria" htmlFor="category" required error={errors.category?.message}>
          <Select id="category" {...form.register("category")}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subcategoria" htmlFor="subcategory" error={errors.subcategory?.message}>
          <Input id="subcategory" list="subcategory-options" {...form.register("subcategory")} placeholder="Ex.: Queijos, Panelas de Ferro (opcional)" />
          <datalist id="subcategory-options">
            {subcategoryOptions.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </Field>
        <Field label="Tipo" htmlFor="type" required error={errors.type?.message}>
          <Select id="type" {...form.register("type")}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status operacional" htmlFor="status" required error={errors.status?.message}>
          <Select id="status" {...form.register("status")}>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
      </section>

      <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">Preço & meta</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field
            label="Preço de venda (R$)"
            htmlFor="salePrice"
            hint="Deixe em branco para marcar como sem preço."
            error={errors.salePrice?.message as string | undefined}
          >
            <Input
              id="salePrice"
              type="number"
              step="0.01"
              min="0"
              {...form.register("salePrice")}
            />
          </Field>
          <Field
            label="Meta de CMV (%)"
            htmlFor="targetCmv"
            hint="0–100. Ex.: 50 para 50%."
            error={errors.targetCmv?.message as string | undefined}
          >
            <Input
              id="targetCmv"
              type="number"
              step="0.1"
              min="0"
              max="100"
              {...form.register("targetCmv")}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">
          Balança (Toledo) e código de barras
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Field
            label="Código na balança"
            htmlFor="scaleCode"
            hint="6 dígitos (ex.: 000229). Só produtos com código entram na carga da balança."
            error={errors.scaleCode?.message as string | undefined}
          >
            <Input
              id="scaleCode"
              inputMode="numeric"
              maxLength={6}
              placeholder="000000"
              {...form.register("scaleCode")}
            />
          </Field>
          <Field
            label="Nome na etiqueta"
            htmlFor="scaleName"
            hint="Máx. 16 caracteres — a balança centraliza o texto e nome maior perde o final."
            error={errors.scaleName?.message as string | undefined}
          >
            <Input
              id="scaleName"
              maxLength={16}
              placeholder="Ex.: Risol Pres/Q/Cat"
              {...form.register("scaleName")}
            />
          </Field>
          <Field
            label="Validade na etiqueta (dias)"
            htmlFor="scaleValidityDays"
            hint="Impressa na etiqueta. Vazio = não imprime."
            error={errors.scaleValidityDays?.message as string | undefined}
          >
            <Input
              id="scaleValidityDays"
              type="number"
              min="0"
              max="999"
              {...form.register("scaleValidityDays")}
            />
          </Field>
          <Field
            label="Código de barras (EAN)"
            htmlFor="barcode"
            hint="Clique no campo e bipe o pacote com o leitor. Pra produtos de fábrica (empório)."
            error={errors.barcode?.message as string | undefined}
          >
            <Input
              id="barcode"
              inputMode="numeric"
              maxLength={14}
              placeholder="7891234567890"
              {...form.register("barcode")}
            />
          </Field>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">
          Fiscal (NFC-e)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Field
            label="NCM"
            htmlFor="ncm"
            hint="8 dígitos. Vazio = padrão das configurações fiscais."
            error={errors.ncm?.message as string | undefined}
          >
            <Input id="ncm" inputMode="numeric" maxLength={8} placeholder="04061010" {...form.register("ncm")} />
          </Field>
          <Field
            label="CEST"
            htmlFor="cest"
            hint="7 dígitos — só se houver substituição tributária."
            error={errors.cest?.message as string | undefined}
          >
            <Input id="cest" inputMode="numeric" maxLength={7} placeholder="1706200" {...form.register("cest")} />
          </Field>
          <Field
            label="CFOP"
            htmlFor="cfop"
            hint="4 dígitos. Vazio = padrão (5102)."
            error={errors.cfop?.message as string | undefined}
          >
            <Input id="cfop" inputMode="numeric" maxLength={4} placeholder="5102" {...form.register("cfop")} />
          </Field>
        </div>
      </section>

      <Field
        label="Descrição comercial (opcional)"
        htmlFor="description"
        hint="Aparece no cardápio online e em PDFs."
      >
        <div className="space-y-2">
          <Textarea id="description" rows={2} {...form.register("description")} />
          <AiDescriptionButton
            kind="PRODUTO"
            id={mode.type === "edit" ? mode.id : null}
            onResult={(text) =>
              form.setValue("description", text, { shouldDirty: true })
            }
          />
        </div>
      </Field>

      <Field
        label="Observações internas (opcional)"
        htmlFor="notes"
        hint="Apenas você vê. Não aparece no cardápio."
      >
        <Textarea id="notes" rows={3} {...form.register("notes")} />
      </Field>

      <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">Cardápio online</h3>
        <div className="space-y-4">
          <Field
            label="Foto principal"
            hint="Faça upload do computador ou cole uma URL externa. Aparece nos cards do cardápio."
          >
            <ImageUploadField
              value={form.watch("imageUrl") ?? ""}
              onChange={(url) =>
                form.setValue("imageUrl", url, { shouldDirty: true })
              }
              placeholder="/menu/frango.jpg"
            />
          </Field>
          <div className="flex items-center gap-2">
            <Checkbox id="showInMenu" {...form.register("showInMenu")} />
            <label htmlFor="showInMenu" className="text-sm text-slate-700">
              Mostrar no cardápio online (apenas se ativo e com preço)
            </label>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="requiresKitchen" {...form.register("requiresKitchen")} />
            <label htmlFor="requiresKitchen" className="text-sm text-slate-700">
              Depende da cozinha
              <span className="block text-xs text-slate-500">
                Marcado: no checkout o cliente escolhe um horário de fim de semana.
                Desmarque para itens de pronta-entrega (empório, congelados, bebidas)
                que podem ser comprados a qualquer hora.
              </span>
            </label>
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Página de detalhe (clique no card)
            </p>
            <Field
              label="Ingredientes (visível ao cliente, opcional)"
              htmlFor="ingredientsPublic"
              hint="Se vazio, o sistema mostra automaticamente os ingredientes da ficha técnica (exceto embalagem, gás e limpeza). Preencha aqui só se quiser uma versão diferente da automática."
            >
              <Textarea
                id="ingredientsPublic"
                rows={2}
                {...form.register("ingredientsPublic")}
                placeholder="Frango caipira, alho, cebola, sal grosso, ervas frescas"
              />
            </Field>
            <Field
              label="Galeria de fotos adicionais (opcional)"
              hint="Faça upload de várias fotos ou cole URLs externas (1 por linha). Aparecem na página de detalhe."
            >
              <GalleryUploadField
                value={(form.watch("gallery") as unknown as string) ?? ""}
                onChange={(multiline) =>
                  form.setValue(
                    "gallery",
                    multiline as unknown as string[],
                    { shouldDirty: true },
                  )
                }
              />
            </Field>
            <Field
              label="Vídeo do YouTube (opcional)"
              htmlFor="youtubeUrl"
              hint="Cole a URL completa. Será incorporado na página de detalhe."
            >
              <Input
                id="youtubeUrl"
                type="text"
                {...form.register("youtubeUrl")}
                placeholder="https://youtube.com/watch?v=..."
              />
            </Field>
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2">
        <Checkbox id="active" {...form.register("active")} />
        <label htmlFor="active" className="text-sm text-slate-700">
          Produto ativo (desmarcar inativa o produto)
        </label>
      </div>

      {serverError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {serverError}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
        <Link
          href="/produtos"
          className="inline-flex h-10 items-center rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancelar
        </Link>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Salvando…" : mode.type === "create" ? "Criar produto" : "Salvar alterações"}
        </Button>
      </div>
    </form>
  );
}
