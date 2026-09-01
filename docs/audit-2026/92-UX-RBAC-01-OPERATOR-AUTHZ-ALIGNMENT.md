# 92 — UX-RBAC-01 · ALINHAMENTO DE AUTORIZAÇÃO DO OPERADOR

**Data:** 2026-09-01 · **Branch:** `ux/target-architecture` (base `4018236`, schema 54) · **Escopo:** alinhar `route access + action authorization + UI visibility` para as 4 superfícies operacionais do OPERADOR, por least privilege. **Zero schema/migration/dependency. Sem PIN/reauth (Fase F).**

---

## ENTREGA (resumo)
```
routes newly allowed to OPERADOR = /pdv · /caixa · /cozinha · /encomendas (+ /api/pdv p/ impressão)

PDV actions      allowed(OPERADOR): criar venda · itens (aberta) · cliente · cupom · pagamento · concluir · progress · imprimir
                 denied(ADMIN-only): cancelSale · reopenSale
Caixa actions    allowed: abrir · sangria/suprimento · fechar sessão CORRENTE   |  (não existe ação de editar sessão fechada)
Cozinha actions  allowed: avançar produção (setSaleProgress)                     |  denied: cancel/reopen/financeiro (via gates de Sale)
Encomenda actions allowed: criar · editar PENDENTE · aprovar · recusar(PENDENTE) · EM_PRODUCAO/PRONTA/ENTREGUE
                 denied(ADMIN-only): setStatus→CANCELADA (após efeitos) · markDepositPaid (financeiro)

server actions audited = sales.ts (10) · cash.ts (3) · order-requests.ts (6) + recon stock/inventories/customers/chat
auth changes           = middleware allowlist (+5 prefixos) · sales.ts cancel/reopen→ADMIN ·
                         order-requests.ts create/update/approve/reject→OPERADOR, setStatus CANCELADA→ADMIN ·
                         4 páginas /encomendas: removido redirect ADMIN-only (rota via middleware, ação via server gate)

privilege-escalation tests = 7 hostis (ADMIN/OPERADOR/sem sessão)
failures                   = 0

schema delta = 0 · migration delta = 0 · dependencies delta = 0 · package/lock delta 0
```

## 1. BEFORE STATE
Nav (Fase A, herdado) mostrava a OPERADOR `/pdv,/caixa,/cozinha,/encomendas`, mas o middleware só permitia `[/dashboard,/vendas,/estoque,/inventarios,/clientes,/assistente]` → clique redirecionava p/ `/vendas` (UX-RBAC-01). Além disso, `sales.ts` tinha **todas** as ações em `requireAuth()` (sem gate ADMIN) — `cancelSale`/`reopenSale` eram server-side callable por qualquer logado (UI escondia, mas não protegia).

## 2. BUSINESS DECISION (Bruno)
OPERADOR deve executar a operação diária de PDV, Caixa, Cozinha e Encomendas — **mas não** ações corretivas/reversão/financeiras/histórico, que seguem ADMIN. `route access ≠ action permission`.

## 3. ROUTE MATRIX (middleware — autoridade real de rota)
`OPERATOR_ALLOWED_PREFIXES` = `/dashboard, /vendas, /estoque, /inventarios, /clientes, /assistente` **+ (novo) `/pdv, /caixa, /cozinha, /encomendas, /api/pdv`** (+ /api/admin, /api/auth, /api/push, /login). Fora disso, OPERADOR → redirect `/vendas`. `matchesPrefix` respeita boundary de segmento, então `/encomendas` cobre `/encomendas/[id]`, `/encomendas/nova`, `/encomendas/[id]/editar`.

## 4. ACTION MATRIX
| Superfície | Ação | Service/primitive | Efeito | OPERADOR | ADMIN | Gate atual |
|---|---|---|---|---|---|---|
| PDV/Vendas | createSale/itens/header/pagamento | createSale/addSaleItem/addSalePayment | monta venda ABERTA | ✅ | ✅ | requireAuth (só ABERTA via ensureEditable) |
| PDV/Vendas | concludeSale | concludeSaleCore | SAIDA+loyalty (canônico) | ✅ | ✅ | requireAuth |
| PDV/Vendas | setSaleProgress | setSaleProgress | tracking/cozinha | ✅ | ✅ | requireAuth |
| PDV/Vendas | **cancelSale** | cancelSale | reversão estoque | ❌ | ✅ | **requireRole("ADMIN")** (novo) |
| PDV/Vendas | **reopenSale** | reopenSale | reabre concluída | ❌ | ✅ | **requireRole("ADMIN")** (novo) |
| Caixa | open/addMovement/close | openSession/addCashMovement/closeSession | caixa corrente | ✅ | ✅ | requireAuth (fecha só ABERTA; sem editar FECHADA) |
| Encomenda | createAdmin/updateAdmin(PENDENTE) | create/updateAdminOrderRequest | rascunho | ✅ | ✅ | **requireRole(["ADMIN","OPERADOR"])** (relaxado) |
| Encomenda | approve/reject(PENDENTE) | approve/rejectOrderRequest | aprova(cria Sale)/recusa | ✅ | ✅ | **requireRole(["ADMIN","OPERADOR"])** (relaxado) |
| Encomenda | setStatus EM_PRODUCAO/PRONTA/ENTREGUE | setOrderRequestStatus | fulfillment (ENTREGUE→concludeSaleCore, DATA-018) | ✅ | ✅ | **requireRole(["ADMIN","OPERADOR"])** (relaxado) |
| Encomenda | **setStatus CANCELADA** | setOrderRequestStatus | cancela após efeitos | ❌ | ✅ | **requireRole("ADMIN")** (sub-gate por target) |
| Encomenda | **markDepositPaid** | markDepositPaid | financeiro (sinal) | ❌ | ✅ | requireRole("ADMIN") (mantido) |

## 5. MIDDLEWARE CHANGES
`src/middleware.ts`: +5 prefixos no `OPERATOR_ALLOWED_PREFIXES` (§3). Nenhuma outra regra alterada (host-routing, auth check, noindex intactos).

## 6. PAGE GATES
Removido `if (role !== "ADMIN") redirect("/dashboard")` das 4 páginas `/encomendas` (list, [id], nova, [id]/editar) — a autoridade de rota passou p/ o middleware; a proteção de mutação está nos server actions. **Mantida** a regra de negócio `if (req.status !== "PENDENTE") redirect(...)` no editar. `/producao`, `/pre-vendas` e demais páginas ADMIN seguem com redirect (continuam ADMIN-only, coerente com middleware). Imports órfãos (`auth`/`redirect`/`session`) limpos.

## 7. SERVER-ACTION GATES
`route access ≠ action permission`: reuso do helper central `requireRole` (não espalhei `if role`). Sale corretivas → ADMIN; encomenda operacional → OPERADOR, cancelamento/sinal → ADMIN (sub-gate por `next==="CANCELADA"`). Defesa em profundidade preservada (middleware + action gate). **UI escondida nunca é a proteção.**

## 8. HOSTILE TESTS (`tests/integration/uxrbac-01-authz.test.ts`, 7 — sessão mockada p/ usuários REAIS)
- cancelSale: OPERADOR **negado** · ADMIN **ok**.
- reopenSale: OPERADOR **negado** (gate antes de qualquer efeito).
- setSaleProgress: OPERADOR **ok**.
- sem sessão: **negado**.
- encomenda approve(PENDENTE) + EM_PRODUCAO: OPERADOR **ok**.
- setStatus CANCELADA: OPERADOR **negado** · ADMIN **ok**; markDepositPaid: OPERADOR **negado**.
- caixa abrir + fechar corrente: OPERADOR **ok**.
Falhas de escalonamento: **0**.

## 9. INVARIANTS PRESERVED
Nenhuma primitive tocada — as ações usam `concludeSaleCore`, claims atômicos (DATA-010), `cancelSale`/`reopenSale`, `closeSession` (CashSession one-open DATA-004), `setOrderRequestStatus` (ENTREGUE→concludeSaleCore DATA-018), outbox (OPS/EXT-02), loyalty (DATA-009). Dar acesso ao OPERADOR **não** criou caminho alternativo — só ajustou quem pode chamar. Ator (userId/closedById/approvedById) segue registrado pelas primitives.

## 10. GATES
`tsc 0 · lint 0 · unit 52 · security 169 · component 37 · integration 171 (inclui UX-RBAC-01 ×7) · npm audit 0 · package/lock delta 0 · build Node 20 OK (Compiled successfully, 52/52 SSG)`.

## 11. REMAINING DEFERRED AUTHORIZATION WORK
- **UX-RBAC-02 (ABERTO — finding separado, pré-existente, fora do escopo das 4 rotas):** ações **destrutivas** em rotas JÁ permitidas ao OPERADOR estão em `requireAuth()` sem gate ADMIN — `customers.deleteCustomer` (**hard delete**), `inventories.cancelInventory`/`closeInventory`, `stock.registerStockMovement` (permite PERDA/AJUSTE corretivos), `customers.sendBirthdayCouponWhatsApp` (envio externo). **Não introduzido por B1.5** (essas rotas já eram operator-allowed) e **não corrigido aqui** (fora do escopo aprovado; exige decisão própria de least-privilege). Severidade MÉDIA. Recomendo revisão dedicada: quais dessas são operacionais (ex.: contagem/fechamento de inventário, entrada de estoque) vs corretivas/ADMIN (hard-delete de cliente, AJUSTE/PERDA, cancelar inventário).
- **PIN/reauth (autorização superior)** — Fase F. Enquanto isso, ação bloqueada permanece bloqueada (sem override).
- **Audit trail** de quem executou ações operacionais sensíveis: os campos existentes (createdById/closedById/approvedById) cobrem o essencial; lacunas específicas → Fase F.

## Classificação
```
UX-RBAC-01 — FIXED / AUTHZ PARITY VALIDATED
UX-RBAC-02 — OPEN (deferido, finding separado)
```

## STOP GATE
B1.5 concluída. **Não iniciar B2.** Middleware + server gates + páginas coerentes; testes hostis 0 falha; invariantes intactos; sem schema/dep. UX-RBAC-02 aberto p/ decisão. Aguardando revisão e GO para **B2 — Pedidos/Agenda**.
