import { prisma } from "@/lib/prisma";

/**
 * Limpeza de fixture ciente de chave estrangeira.
 *
 * Por que existe: `data-001` e `data-007` tinham cada um seu `clearAll()` privado que
 * apagava `Product` depois de `SaleItem` — mas `Product` tem QUATRO dependentes RESTRICT,
 * não um. Com 56 `ComboItem` residuais no staging (seed de 20/09), o `product.deleteMany()`
 * era barrado por `ComboItem_productId_fkey` e a fixture morria na preparação, antes de
 * qualquer asserção. O teste não falhava por regressão: falhava por vizinhança.
 *
 * A ordem abaixo NÃO foi deduzida do schema.prisma — foi lida do banco, em
 * `information_schema`, que é onde a restrição de verdade mora:
 *
 *   Product    ← RESTRICT: ComboItem · OrderRequestItem · SaleItem · SalesEventProduct
 *               ← CASCADE:  ProductPriceHistory · Recipe          (somem sozinhos)
 *               ← SET NULL: ComboAddon · RafflePrize              (soltam sozinhos)
 *
 *   Ingredient ← RESTRICT: InventoryItem · PurchaseItem · RecipeItem · StockMovement
 *               ← CASCADE:  IngredientAlias · IngredientPriceHistory
 *
 * Propriedades que estas funções garantem, e que as antigas não garantiam:
 *
 *   SELF-CONTAINED    — não depende de o banco já estar limpo
 *   FK-AWARE          — apaga na ordem de dependência real
 *   ORDER-INDEPENDENT — rodar duas vezes, ou depois de outro teste, dá o mesmo resultado
 *
 * Estas funções apagam TUDO das tabelas que tocam. São para as suítes de integração e
 * segurança, que rodam contra o banco isolado de staging (porta 5544) — nunca produção.
 */

/** Tudo que precisa sumir antes de `Product` poder ser apagado. */
export async function limparDependentesDeProduto() {
  await prisma.comboItem.deleteMany();
  await prisma.comboAddon.deleteMany().catch(() => {});
  await prisma.combo.deleteMany();
  await prisma.orderRequestItem.deleteMany();
  await prisma.orderRequest.deleteMany();
  await prisma.salesEventProduct.deleteMany().catch(() => {});
  await prisma.saleItem.deleteMany();
}

/** Tudo que precisa sumir antes de `Ingredient` poder ser apagado. */
export async function limparDependentesDeIngrediente() {
  await prisma.inventoryItem.deleteMany().catch(() => {});
  await prisma.inventory.deleteMany().catch(() => {});
  await prisma.purchaseItem.deleteMany().catch(() => {});
  await prisma.purchase.deleteMany().catch(() => {});
  await prisma.recipeItem.deleteMany();
  await prisma.stockMovement.deleteMany();
}

/**
 * Zera catálogo e vendas na ordem correta.
 *
 * `SalePayment` vem antes de `OnlinePayment` de propósito: desde o schema62 a linha de
 * provedor referencia `OnlinePayment` com FK RESTRICT (ver a trilha R1 da auditoria).
 * Inverter essa dupla quebra de um jeito que parece bug de teste e não é.
 */
export async function limparCatalogoEVendas() {
  await prisma.paymentReconciliationCase.deleteMany().catch(() => {});
  await prisma.salePayment.deleteMany().catch(() => {});
  await prisma.onlinePayment.deleteMany().catch(() => {});

  await limparDependentesDeProduto();
  await prisma.sale.deleteMany();

  await limparDependentesDeIngrediente();
  await prisma.recipe.deleteMany();

  await prisma.product.deleteMany();
  await prisma.ingredient.deleteMany();
}

/** Clientes e o que pendura neles. */
export async function limparClientes() {
  await prisma.loyaltyTransaction.deleteMany().catch(() => {});
  await prisma.customer.deleteMany();
}
