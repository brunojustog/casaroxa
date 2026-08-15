"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  createComboAddonAction,
  updateComboAddonAction,
  deleteComboAddonAction,
} from "@/server/actions/combo-addons";

export type EditorAddon = {
  id: string;
  name: string;
  priceDelta: number;
  productId: string | null;
  productName: string | null;
  quantity: number;
  maxQty: number;
  active: boolean;
};

type ProductOpt = { id: string; name: string };

export function ComboAddonsManager({
  comboId,
  addons,
  products,
}: {
  comboId: string;
  addons: EditorAddon[];
  products: ProductOpt[];
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-base font-semibold text-slate-900">
        Acréscimos deste combo
      </h2>
      <p className="mt-0.5 text-sm text-slate-500">
        Itens opcionais que o cliente soma no combo (ex.: “+1 Frango +R$54,90”).
        Se você ligar um produto, cada unidade dá baixa no estoque dele.
      </p>

      <div className="mt-4 space-y-3">
        {addons.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-sm text-slate-500">
            Nenhum acréscimo ainda. Adicione abaixo.
          </p>
        ) : (
          addons.map((a) => (
            <AddonRow
              key={a.id}
              comboId={comboId}
              addon={a}
              products={products}
            />
          ))
        )}
      </div>

      <div className="mt-5 border-t border-slate-200 pt-4">
        <AddAddonForm comboId={comboId} products={products} />
      </div>
    </section>
  );
}

function AddonRow({
  comboId,
  addon,
  products,
}: {
  comboId: string;
  addon: EditorAddon;
  products: ProductOpt[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(addon.name);
  const [price, setPrice] = useState(String(addon.priceDelta));
  const [productId, setProductId] = useState(addon.productId ?? "");
  const [quantity, setQuantity] = useState(String(addon.quantity));
  const [maxQty, setMaxQty] = useState(String(addon.maxQty));
  const [active, setActive] = useState(addon.active);
  const [error, setError] = useState<string | null>(null);

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await updateComboAddonAction(addon.id, comboId, {
        name,
        priceDelta: price,
        productId: productId || null,
        quantity,
        maxQty,
        active,
      });
      if (!res.ok) return setError(res.error);
      router.refresh();
    });
  }

  function remove() {
    if (!window.confirm(`Remover o acréscimo "${addon.name}"?`)) return;
    startTransition(async () => {
      const res = await deleteComboAddonAction(addon.id, comboId);
      if (!res.ok) window.alert(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-end">
        <label className="md:col-span-4 text-xs text-slate-600">
          Nome
          <Input value={name} onChange={(e) => setName(e.target.value)} className="mt-0.5" />
        </label>
        <label className="md:col-span-2 text-xs text-slate-600">
          + Preço (R$)
          <Input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className="mt-0.5" />
        </label>
        <label className="md:col-span-4 text-xs text-slate-600">
          Produto (estoque)
          <Select value={productId} onChange={(e) => setProductId(e.target.value)} className="mt-0.5">
            <option value="">— nenhum —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </label>
        <label className="md:col-span-1 text-xs text-slate-600">
          Máx.
          <Input type="number" min="1" value={maxQty} onChange={(e) => setMaxQty(e.target.value)} className="mt-0.5" />
        </label>
        <label className="md:col-span-1 flex items-center gap-1 text-xs text-slate-600">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Ativo
        </label>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <label className="text-xs text-slate-500">
          Qtd do produto por unidade:{" "}
          <input
            type="number"
            step="0.0001"
            min="0"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="w-20 rounded border border-slate-300 px-2 py-0.5 text-sm"
          />
        </label>
        <div className="flex items-center gap-2">
          {error && (
            <span className="flex items-center gap-1 text-xs text-red-600">
              <AlertCircle className="h-3 w-3" />
              {error}
            </span>
          )}
          <Button size="sm" variant="secondary" onClick={save} disabled={pending}>
            Salvar
          </Button>
          <button
            type="button"
            onClick={remove}
            disabled={pending}
            className="rounded-md p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
            title="Remover acréscimo"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function AddAddonForm({
  comboId,
  products,
}: {
  comboId: string;
  products: ProductOpt[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [maxQty, setMaxQty] = useState("5");
  const [error, setError] = useState<string | null>(null);

  function add() {
    setError(null);
    startTransition(async () => {
      const res = await createComboAddonAction(comboId, {
        name,
        priceDelta: price,
        productId: productId || null,
        quantity,
        maxQty,
        active: true,
      });
      if (!res.ok) return setError(res.error);
      setName("");
      setPrice("");
      setProductId("");
      setQuantity("1");
      setMaxQty("5");
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-800">Adicionar acréscimo</h3>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-end">
        <label className="md:col-span-4 text-xs text-slate-600">
          Nome
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="+1 Frango Assado" className="mt-0.5" />
        </label>
        <label className="md:col-span-2 text-xs text-slate-600">
          + Preço (R$)
          <Input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="54,90" className="mt-0.5" />
        </label>
        <label className="md:col-span-4 text-xs text-slate-600">
          Produto (estoque)
          <Select value={productId} onChange={(e) => setProductId(e.target.value)} className="mt-0.5">
            <option value="">— nenhum —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </label>
        <label className="md:col-span-2 text-xs text-slate-600">
          Máx.
          <Input type="number" min="1" value={maxQty} onChange={(e) => setMaxQty(e.target.value)} className="mt-0.5" />
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs text-slate-500">
          Qtd do produto por unidade:{" "}
          <input
            type="number"
            step="0.0001"
            min="0"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="w-20 rounded border border-slate-300 px-2 py-0.5 text-sm"
          />
        </label>
        <div className="flex items-center gap-2">
          {error && (
            <span className="flex items-center gap-1 text-xs text-red-600">
              <AlertCircle className="h-3 w-3" />
              {error}
            </span>
          )}
          <Button onClick={add} disabled={pending || !name.trim() || !price}>
            <Plus className="h-4 w-4" />
            {pending ? "Adicionando…" : "Adicionar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
