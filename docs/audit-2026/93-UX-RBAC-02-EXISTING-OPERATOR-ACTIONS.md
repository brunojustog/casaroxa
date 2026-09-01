# 93 — UX-RBAC-02 · LEAST-PRIVILEGE EM AÇÕES PRÉ-EXISTENTES DO OPERADOR

**Data:** 2026-09-01 · **Branch:** `ux/target-architecture` (base `4018236`, schema 54) · **Escopo:** alinhar ao menor privilégio 5 ações destrutivas que estavam apenas em `requireAuth()` em rotas já acessíveis ao OPERADOR. **Zero schema/migration/dependency. Sem PIN/reauth (Fase F). Sem redesenho de UI.**

---

## ENTREGA (resumo)
```
deleteCustomer      = ADMIN ONLY (gated)  + integridade: DATA/CUSTOMER-DELETE-01 ABERTO (cascade)
cancelInventory     = ADMIN ONLY
closeInventory      = ADMIN ONLY  (gera StockMovement AJUSTE/PERDA — reconciliação de ledger, cenário B)
PERDA               = OPERADOR + ADMIN  (evento operacional; ator `userId` registrado — provado)
AJUSTE              = ADMIN ONLY  (correção direta do ledger)
ENTRADA / SAIDA     = ADMIN ONLY  (atalho manual; primitives canônicas = Compras / Sale)
birthday WhatsApp   = ADMIN ONLY  (marketing/CRM, não operacional)

new findings                = DATA/CUSTOMER-DELETE-01 (cascade delete de histórico de fidelidade/referral)
historical materialization  = PENDENTE (SSH read-only indisponível; não fabricado)
hostile tests               = 9 (uxrbac-02), 0 falha de escalonamento
gates                       = tsc 0 · lint 0 · unit 52 · security 169 · component 37 · integration 180 ·
                              npm audit 0 · package/lock delta 0 · build Node 20 OK (52/52 SSG)
schema delta = 0 · migration delta = 0 · dependency delta = 0
```

## 1. AUDIT DE EFEITO REAL (antes de mudar gates)
| Ação | Objeto | Mutação | Estoque | Financeiro | WhatsApp | Reversível | Histórico | Ator | Era OPERADOR? |
|---|---|---|---|---|---|---|---|---|---|
| `deleteCustomer` | Customer | **hard delete** (bloqueado se houver Sale) | não | via cascade↓ | não | **NÃO** | **apaga por cascade** | — | sim (requireAuth) |
| `cancelInventory` | Inventory | status → CANCELADA + closedAt | não (só status) | não | não | — | preserva | — | sim |
| `closeInventory` | Inventory + StockMovement | claim ABERTA→FECHADA **+ cria AJUSTE/PERDA** por divergência (DATA-010A) | **SIM (ledger)** | não | não | difícil | escreve ledger | `userId` | sim |
| `registerStockMovement` | StockMovement | cria movimento do `type` | **SIM** | não | não | via novo movimento | append-only + `userId` | `userId` | sim |
| `sendBirthdayCouponWhatsApp` | Coupon + WhatsApp | gera cupom + **envia msg** | não | não | **SIM (envio)** | — | — | — | sim |

## 2. deleteCustomer → ADMIN + DATA/CUSTOMER-DELETE-01
`customer.service.deleteCustomer` bloqueia se `sale.count({customerId})>0` (BusinessError); senão `prisma.customer.delete`. **Gate aplicado: `requireRole("ADMIN")`.**
⚠️ **Integridade (novo finding):** várias relações apontam para `Customer` com `onDelete: Cascade` — incluindo **`LoyaltyTransaction` (ledger de pontos)**, `RaffleReferral`, e outras (linhas 1271/1365/1366/1394/1437/2201 do schema). A trava só verifica **Sale**; um Customer **sem Sale** mas com fidelidade/ADJUST/referral pode ser deletado, **cascateando a exclusão desse histórico**. Isso NÃO é resolvido por gate de autz. → **DATA/CUSTOMER-DELETE-01 (ABERTO)**, severidade MÉDIA-ALTA. Correção futura (com GO, sem schema agora): soft-delete (`active=false`, padrão já usado em Ingredient/Product/Combo/Supplier) OU trocar Cascade→Restrict/SetNull nas relações de histórico + ampliar a trava. **STOP nessa ação além do gate** (não implementei soft-delete).

## 3. cancelInventory → ADMIN
Ação de correção/abandono de contagem iniciada. Só muda status (sem ledger), mas por política é ADMIN. **`requireRole("ADMIN")`.**

## 4. closeInventory → ADMIN (cenário B)
Auditado: **NÃO** é mero “fechar” — `closeInventory` reconcilia contado × saldo e **cria StockMovement AJUSTE (sobra) / PERDA (falta)** (mutação de ledger). Exige ≥1 item contado. Por escrever no ledger → **ADMIN** (`requireRole("ADMIN")`). Contagem/adição de itens (`createInventory`/`addInventoryItem`/`countInventoryItem`) permanece OPERADOR (operacional). Split fino (contar=OPERADOR / aplicar ajuste=ADMIN) fica p/ Fase F, se desejado.

## 5. registerStockMovement → autorização POR TIPO (após validar)
Gate aplicado **depois** do parse (não confia no `type` cru): `if (parsed.data.type !== "PERDA") requireRole("ADMIN")`.
- **PERDA** → OPERADOR + ADMIN (descarte/vencimento é evento operacional legítimo; ator `userId` registrado — provado no teste; quantidade/ingrediente explícitos via schema; `notes` opcional para motivo; não altera custo/preço/config).
- **AJUSTE** → ADMIN (corrige diretamente a posição do ledger).
- **ENTRADA / SAIDA** → ADMIN (as primitives canônicas são **Compras** (ENTRADA) e **Sale/concludeSale** (SAIDA); o movimento manual é atalho/correção — não deve virar bypass do fluxo canônico).

## 6. sendBirthdayCouponWhatsApp → ADMIN
Comunicação de marketing/CRM, não requisito de operação diária. **`requireRole("ADMIN")`.** (Consulta de cliente segue permitida pela regra existente de `/clientes`.)

## 7. PROTEÇÃO SERVER-SIDE (não UI)
Todos os gates são server-side via helper central `requireRole` (reuso; sem `if role` espalhado). Os testes chamam os **server actions diretamente** com sessão OPERADOR — UI escondida não é a proteção. Entrypoints: essas ações são expostas apenas como server actions (não há API route paralela que contorne o gate — auditado).

## 8. HOSTILE TESTS (`tests/integration/uxrbac-02-authz.test.ts`, 9)
- deleteCustomer: OPERADOR **negado** · ADMIN **ok** (cliente sem venda).
- cancelInventory: OPERADOR **negado** · ADMIN **ok**.
- closeInventory (com item contado): OPERADOR **negado** · ADMIN **ok**.
- registerStockMovement PERDA: OPERADOR **ok** + `userId===operador` (ator provado); AJUSTE: OPERADOR **negado** · ADMIN **ok**; ENTRADA/SAIDA: OPERADOR **negado**.
- birthday WhatsApp: OPERADOR **negado** · ADMIN **ok** (provider mockado).
- sem sessão: todas **negadas**.
Falhas de escalonamento: **0**.

## 9. RECON HISTÓRICO
SSH read-only à prod indisponível nesta sessão (credencial não carregada). **Não fabriquei números.** Registrado: `historical materialization — EVIDENCE PENDING (local SSH credential)`. Quando disponível, checar: hard-deletes de Customer, AJUSTE/PERDA manuais sem ator, inventários cancelados/fechados por OPERADOR, envios de aniversário por OPERADOR.

## 10. INVARIANTES / ESCOPO
Nenhuma aritmética de estoque, loyalty, pagamento, outbox ou conteúdo de WhatsApp alterada. Só gates de autz + imports. `schema/migration/dependency` delta 0. Sem `OperationalOrder`/Pedidos/Agenda tocados.

## 11. GATES
`tsc 0 · lint 0 · unit 52 · security 169 · component 37 · integration 180 (inclui UX-RBAC-02 ×9) · npm audit 0 · package/lock delta 0 · build Node 20 OK (52/52 SSG)`.

## Classificação
```
UX-RBAC-02 — FIXED / AUTHZ LEAST-PRIVILEGE VALIDATED
DATA/CUSTOMER-DELETE-01 — OPEN (integridade de cascade no hard delete de Customer)
```

## STOP GATE
B1.6 concluída. **Não iniciar B2.** 5 ações gated por least-privilege; hostis 0 falha; DATA/CUSTOMER-DELETE-01 aberto p/ decisão (sem schema agora). Aguardando revisão e GO para **B2 — Pedidos/Agenda**.
