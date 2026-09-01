# 95 — RC PROD · RBAC + CUSTOMER HISTORY INTEGRITY

**Data:** 2026-09-01 · **Branch:** `rc/rbac-customer-integrity` · **Base:** exatamente `4018236` (prod, schema 54). RC **independente** contendo apenas os hardenings de autorização/integridade — **SEM a reformulação UX** (A0/nav/OperationalOrder ficam fora). **NÃO deployado.**

---

## Patches portados (do branch UX → RC, só runtime/test/migration/docs)
| Finding | runtime | schema/migration | tests | docs |
|---|---|---|---|---|
| UX-RBAC-01 (`f837228`) | middleware.ts · sales.ts · order-requests.ts · 4× encomendas/*.tsx | — | uxrbac-01-authz | 92 |
| UX-RBAC-02 (`2e63262`) | customers.ts · inventories.ts · stock.ts | — | uxrbac-02-authz | 93 |
| DATA/CUSTOMER-DELETE-01 (`2aef3ab`) | customer.service.ts | schema.prisma (8 onDelete) + migration `20260901120000` | data-customer-delete-01 + cleanup fixes (data-006/010a/013) | 94 |
| suporte a testes | — | — | whatsapp-mock.ts (helper) + fix de cleanup em `pay-01` (security) | — |

## Patches REJEITADOS (não pertencem a este release)
A0 (ui/* Dialog/Toast/StatusBadge/Spinner/Skeleton, providers/AppToaster, vitest.components.config, tests/components/*) · Fase A (nav-config, NavTree, MobileNav, Sidebar, Header/layout de nav) · B1 (domain/operational-order, lib/operational-day, operational-order.service + testes) · docs 87–91. **Nenhuma devDependency da A0 (happy-dom/@testing-library) entra** → `package/lock` intactos.

## Escopo verificado (diff `4018236 → RC`)
```
runtime files changed = 10  (middleware · sales/order-requests/customers/inventories/stock actions · customer.service · 4 encomendas pages)
schema files changed  = 1   (prisma/schema.prisma — 8 linhas onDelete)
migrations            = +1  (20260901120000_customer_history_integrity) → 54→55
tests                 = 3 novos (uxrbac-01/02, data-customer-delete-01) + 4 cleanup (data-006/010a/013, security/pay-01) + 1 helper (whatsapp-mock)
dependencies          = 0   (package.json/lock delta 0 · lock 08bde82cc460d498…)
UX/A0/nav/OperationalOrder = 0
```

## Schema 54 → 55 (FK inventory, reauditado no RC)
Migration troca `ON DELETE` p/ **RESTRICT** nas 8 relações históricas; efêmeras mantidas. Confirmado no banco recém-migrado (`pg_constraint.confdeltype`): **8 `r` (RESTRICT) · 2 `c` (Cascade) · 3 `n` (SetNull)**.
| RESTRICT (r) | Cascade (c) | SetNull (n) |
|---|---|---|
| Sale · OrderRequest · OnlinePayment · LoyaltyTransaction · RaffleReferral(referrer) · RaffleReferral(referred) · RaffleEntry · CustomerReview | CustomerSession · CampaignDelivery | CustomerPushSubscription · WaConversation · AbandonedCart |
Constraints reais alteradas: `Sale_customerId_fkey`, `OrderRequest_customerId_fkey`, `LoyaltyTransaction_customerId_fkey`, `RaffleReferral_referrerCustomerId_fkey`, `RaffleReferral_referredCustomerId_fkey`, `RaffleEntry_customerId_fkey`, `CustomerReview_customerId_fkey` (OnlinePayment já era RESTRICT por default). **Sem backfill, sem delete/alteração de dados.**

### Migration gates
- **Clean DB:** `migrate deploy` 0→55 OK · confdeltype 8r/2c/3n · `_prisma_migrations`=55.
- **Incremental (prod-like):** DB em 54 → `LoyaltyTransaction_customerId_fkey = c`; aplica 55 → `= r`. 54→55 comprovado.

## RBAC matrix (server-side; reexecutado no RC — hostis)
| Ação | OPERADOR | ADMIN |
|---|---|---|
| PDV: criar/itens/pagar/concluir/progress · Caixa abrir/mov/fechar corrente · Cozinha progress · Encomenda aprovar/EM_PRODUCAO/PRONTA/ENTREGUE · PERDA de estoque | ✅ | ✅ |
| cancelSale · reopenSale · setStatus CANCELADA · markDepositPaid · cancelInventory · closeInventory · AJUSTE/ENTRADA/SAIDA manual · deleteCustomer · birthday WhatsApp | ❌ (server) | ✅ |
| sem sessão | ❌ | ❌ |

## Tests (RC real)
- **Integridade (6):** unused delete OK · Sale/Loyalty(sem Sale)/OrderRequest/RaffleReferral → denied (service + DB-direct FK P2003) · concorrência sem perda.
- **RBAC hostis (7+9):** uxrbac-01 (Sale/encomenda/caixa) + uxrbac-02 (deleteCustomer/inventory/stock-por-tipo/birthday) — 0 escalonamento.
- **Suíte completa sob schema55:** unit 32/32 · security 169/169 (21 arq) · integration 173/173 (27 arq). tsc 0 · lint 0 · npm audit 0. (Sem component tests — A0 fora do RC.)
- **Cleanup test-only:** Restrict expôs cleanups que apagavam Customer antes dos filhos (data-006/010a/013 + security/pay-01) → corrigida só a ordem; sem mudança de fluxo/asserção.

## Rollback compatibility (crítico — ponto 9)
- **App NOVA (RC) + schema55:** validado (todas as suítes verdes).
- **App 4018236 + schema55:** **compatível.** A migration é FK-tightening puro (nenhuma coluna/tabela alterada) → todas as queries do app antigo funcionam. Único delta comportamental: um `deleteCustomer` do app antigo sobre Customer com histórico recebe **erro de FK (P2003)** em vez de cascade — **mais seguro** (o app antigo também não tinha fluxo de negócio que dependesse desse cascade). *(Nota: rodar a suíte ANTIGA de 4018236 sob schema55 falharia só nos cleanups de teste que apagavam Customer antes dos filhos — ruído de teste, não de runtime.)*
- **Preferência de rollback:** `app → 4018236`, **DB permanece 55** (não reafrouxar FKs num rollback normal). Reverter a migration (reafrouxar) só se explicitamente necessário; é seguro (sem tocar dados).

## Supply-chain (artefato produtivo novo)
```
Node                20  (clean-room node:20-slim, npm ci do lock)
lock SHA256         08bde82cc460d498…  (inalterado vs prod)
npm audit           0
dependency set      __DEPS__  (walk node_modules name@version — comparar vs prod 545)
EtherHiding scan    __ETHER__ (assinatura do injetor em .next/node_modules)
Image ID            __IMAGEID__
/app/COMMIT (OCI)   __RCREV__
tarball SHA256      __TARSHA__
```

## Artifact identity (ponto 14)
```
RC revision   __RCREV__   (branch rc/rbac-customer-integrity, base 4018236, só os 3 patches)
source base   4018236
migration count 55
lock SHA256   08bde82cc460d498…
Image ID      __IMAGEID__
tarball       __TARBALL__  SHA256 __TARSHA__
```
(Não usa `2aef3ab` como revision — o RC é derivado da baseline real `4018236`.)

## DEPLOY READINESS (ponto 15/16 — PARAR antes do deploy)
Diff `4018236 → RC` = **só** os 10 runtime + 1 schema + 1 migration + testes + docs (acima). Gates completos verdes. Migration 54→55 validada (clean + incremental) com FK RESTRICT confirmado. Rollback compat documentado.
```
__DEPLOYSTATUS__
```
**PARADO aguardando GO de deploy.** Não iniciar B2.
