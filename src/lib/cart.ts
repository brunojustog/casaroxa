/**
 * Tipos e helpers do carrinho público (cardápio online).
 * Persiste em localStorage com versionamento para invalidar formato antigo.
 */

// v2: passou a guardar requiresKitchen por item (agendamento no checkout).
// v3: combos podem carregar acréscimos (addons) selecionados pelo cliente.
export const CART_STORAGE_KEY = "casaroxa.cart.v2";

/** Acréscimo selecionado num combo (ex.: "+1 Frango" x2). */
export type CartAddon = {
  addonId: string;
  name: string;
  /** Preço somado por unidade do acréscimo. */
  priceDelta: number;
  /** Quantas unidades do acréscimo o cliente escolheu (>0). */
  quantity: number;
};

export type CartItem = {
  /** id do Product ou Combo */
  id: string;
  kind: "PRODUTO" | "COMBO";
  name: string;
  price: number;
  imageUrl: string | null;
  quantity: number;
  /** true = depende da cozinha (exige agendar horário de fim de semana no
   *  checkout). Default true por segurança se ausente. */
  requiresKitchen: boolean;
  /** Acréscimos escolhidos (só combos). Ausente/vazio = sem acréscimo. */
  addons?: CartAddon[];
};

/** Acréscimos válidos (quantidade > 0) de um item. */
function activeAddons(item: Pick<CartItem, "addons">): CartAddon[] {
  return (item.addons ?? []).filter((a) => a.quantity > 0);
}

/** Preço de UMA unidade do item (combo/produto) já com os acréscimos. */
export function itemUnitPrice(item: CartItem): number {
  const extra = activeAddons(item).reduce(
    (s, a) => s + a.priceDelta * a.quantity,
    0,
  );
  return item.price + extra;
}

/** Algum item do carrinho depende da cozinha? (ausente = tratado como sim). */
export function cartNeedsKitchen(cart: Cart): boolean {
  return cart.items.some((it) => it.requiresKitchen !== false);
}

export type Cart = {
  items: CartItem[];
};

export const EMPTY_CART: Cart = { items: [] };

export function cartTotal(cart: Cart): number {
  return cart.items.reduce((acc, it) => acc + itemUnitPrice(it) * it.quantity, 0);
}

export function cartCount(cart: Cart): number {
  return cart.items.reduce((acc, it) => acc + it.quantity, 0);
}

/**
 * Chave única do item no carrinho. Inclui os acréscimos, então "Combo + 1
 * frango" e "Combo" sozinho são linhas diferentes (e "Combo + 1 frango" some
 * com "Combo + 2 frangos"). Item sem acréscimo mantém a chave antiga.
 */
export function cartKeyOf(
  item: Pick<CartItem, "id" | "kind" | "addons">,
): string {
  const base = `${item.kind}:${item.id}`;
  const addons = activeAddons(item);
  if (addons.length === 0) return base;
  const sig = addons
    .map((a) => `${a.addonId}x${a.quantity}`)
    .sort()
    .join(",");
  return `${base}|${sig}`;
}

export function addItem(cart: Cart, item: Omit<CartItem, "quantity">): Cart {
  const key = cartKeyOf(item);
  const existing = cart.items.find((i) => cartKeyOf(i) === key);
  if (existing) {
    return {
      items: cart.items.map((i) =>
        cartKeyOf(i) === key ? { ...i, quantity: i.quantity + 1 } : i,
      ),
    };
  }
  return { items: [...cart.items, { ...item, quantity: 1 }] };
}

export function setQuantity(cart: Cart, key: string, quantity: number): Cart {
  if (quantity <= 0) return removeItem(cart, key);
  return {
    items: cart.items.map((i) => (cartKeyOf(i) === key ? { ...i, quantity } : i)),
  };
}

export function removeItem(cart: Cart, key: string): Cart {
  return { items: cart.items.filter((i) => cartKeyOf(i) !== key) };
}

export function clearCart(): Cart {
  return EMPTY_CART;
}
