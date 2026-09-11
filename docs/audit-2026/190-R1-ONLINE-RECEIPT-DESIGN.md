# 190 — R1 ONLINE RECEIPT DESIGN — SalePayment como recibo contábil canônico (manual + provedor aceito)

**Data:** 2026-09-11 · **Produção (read-only):** runtime `2d11f5c`, schema **61**, `PaymentReconciliationCase` 41 BACKFILL / 0 LIVE · **Base:** docs [188](188-RECEIPT-IDENTITY-01-CHARACTERIZATION.md)/[189](189-ONLINE-RECEIPT-MODEL-CHARACTERIZATION.md) · **Escopo:** DESIGN ONLY — 0 código / schema / migration / mutação de prod / alteração dos 41 cases / backfill #104 / link #37. `implementation authorized = NO`.

## §1 Canary hard gate — PASS
recon `origin=LIVE` = **0** (total 41) · PAY-13a = **0** · PAY-13b1 = **0**. Sem canário natural.

## §2 Invariante-alvo
Todo **recibo financeiro normal aceito** reconhecido por uma Sale tem **exatamente uma** representação canônica `SalePayment` (MANUAL ou PROVIDER). **NÃO** significa "todo OnlinePayment RECEIVED cria SalePayment" — exceções (PAY-10/PAY-13/superseded/double) permanecem só como fato do provedor + reconciliation.

## §3/§4 Forma R1 (proposta, não implementada)
```
enum SalePaymentSource { MANUAL, PROVIDER }
SalePayment.source           SalePaymentSource   // NOT NULL, default MANUAL (ver §44)
SalePayment.onlinePaymentId  String?             // nullable
```
Invariantes de DB (SQL cru, além do TypeScript):
- **CHECK** `sp_source_shape`: `(source='MANUAL' AND "onlinePaymentId" IS NULL) OR (source='PROVIDER' AND "onlinePaymentId" IS NOT NULL)`.
- **UNIQUE parcial** `sp_provider_online_unique`: `UNIQUE("onlinePaymentId") WHERE "onlinePaymentId" IS NOT NULL` (defesa em profundidade da idempotência 1:1).
- **FK** `SalePayment.onlinePaymentId → OnlinePayment(id) ON DELETE RESTRICT ON UPDATE CASCADE`.

## §5 Migração das rows existentes
Writer census (docs 188/189, reconfirmado): **único criador de SalePayment em runtime = `addSalePayment` (manual)**; nenhum outro `salePayment.create` em `src/`. ⇒ **todas as rows existentes são MANUAL** deterministicamente ⇒ backfill `source=MANUAL` em 100% (sem inferir por method/note/amount/timestamp). `onlinePaymentId` = NULL em todas.

## §6 Compatibilidade com runtime antigo
`source NOT NULL DEFAULT 'MANUAL'` + `onlinePaymentId` nullable ⇒ o runtime antigo (2d11f5c, sem conhecimento das colunas) continua inserindo pagamentos manuais (o default preenche `source`; ignora `onlinePaymentId`). **Compatibilidade estrutural = SIM**; **rollback semântico seguro = SÓ antes da 1ª row PROVIDER** (ver §32).

## §7 Column census — SalePayment (autoritativo, schema.prisma)
| coluna | nullable | default | significado (manual) | insert-required |
|---|---|---|---|---|
| id | não | cuid() | — | auto |
| saleId | não | — | Sale (FK **Cascade**) | sim |
| method | não | — | PaymentMethod (operador) | sim |
| amount | não | — | **bruto aplicado** (base do totalPaid) | sim |
| feePercent | não | 0 | taxa fração (estimada) | default |
| feeAmount | não | 0 | taxa R$ (estimada) | default |
| netAmount | não | — | amount − feeAmount | sim |
| receivedAmount | **sim** | — | só DINHEIRO (troco) | não |
| notes | **sim** | — | observação | não |
| createdAt | não | now() | — | auto |
**Não há `userId`/`operatorId`/`createdBy`/`updatedAt`.** ⇒ §11 (actor) é **não-aplicável** — não há campo de ator para preencher com valor fictício.

## §8 Valores verídicos no momento do recibo do provedor aceito
| campo | classe | fonte |
|---|---|---|
| amount | **exact** | `OnlinePayment.value` (bruto) |
| method | **derivable** | mapear `OnlinePayment.billingType` → PaymentMethod (§12) |
| source | exact | `PROVIDER` |
| onlinePaymentId | exact | `OnlinePayment.id` |
| feeAmount/netAmount | **estimated / provider-reported** | ver §9 |
| receivedAmount | **not applicable** | NULL (não é dinheiro físico) |
| notes | derivable | nota de sistema (ex.: "Recibo do provedor — Asaas <asaasPaymentId>") |
| createdAt | exact | now() (momento da aceitação) |
Nenhum campo recebe valor fictício "só porque o schema exige".

## §9 Fee/net — reavaliação (NÃO é blocker, MAS não pode ser fee=0 cego)
`OnlinePayment` **não tem coluna fee/net**; o webhook só persiste o payload cru em `lastEventRaw` (Json) e **não** extrai `netValue`. Logo, hoje, net/fee **não** está estruturado. Opções (§10):
- **C (preferida)**: no aceite, ler `payment.netValue` do payload Asaas (presente em PAYMENT_RECEIVED) → `netAmount = netValue`, `feeAmount = value − netValue`, `feePercent = fee/value`. **Net verídico (figura do provedor).** Requer parse mínimo do payload já persistido.
- **B (fallback)**: se `netValue` ausente, usar `defaultFeePercentForMethod` (**mesma estimativa que o cartão manual já usa hoje**) → net = amount − feeEstimada. **Não é uma mentira nova** — é o modelo de estimativa já em produção.
- **Nunca** preencher `fee=0 / net=gross` silenciosamente (subestima taxas / superestima líquido no relatório de formas de pagamento).
**Veredito:** C-preferida com B-fallback mantém `netAmount NOT NULL` sem tornar o schema mentiroso e sem colunas nullable novas. **Não é blocker.**

## §10 Se fee/net fosse desconhecido
A (nullable fee/net) e D (outra representação) aumentariam blast (reescrita da matemática de todos os relatórios que assumem non-null). C/B evitam isso preservando a semântica atual. Só reportar blocker se C **e** B falhassem — não é o caso.

## §11 Actor
Sem campo de ator no SalePayment ⇒ nada a fabricar. A origem "sistema/provedor" é expressa por `source=PROVIDER` (+ nota de sistema). Nenhuma mudança de nulabilidade/metadata de ator necessária.

## §12 Method
`OnlinePaymentBillingType {PIX, CREDIT_CARD, BOLETO}` → `PaymentMethod`: **PIX→PIX**, **CREDIT_CARD→CARTAO_CREDITO**, **BOLETO→OUTRO** (BOLETO não exposto hoje; mapear explicitamente quando/for exposto). Deriva do **fato persistido** `billingType`, nunca de heurística.

## §13 Boundary do recibo do provedor aceito — `PROVIDER_RECEIPT_ACCEPTED_FOR_SALE`
Predicado (mapeado aos checks reais):
- `OnlinePayment.status ∈ {RECEIVED, CONFIRMED}` (fato financeiro do provedor); **E**
- pertence à Sale corrente/ativa (schema61: 1 OnlinePayment por Sale via `saleId @unique`; futuro multi-attempt = tentativa corrente); **E**
- **validação de valor PAY-13 passou** (valor casa a semântica de settlement); **E**
- a Sale foi **efetivamente concluída pelo fluxo do provedor** (`concludeSaleCore` venceu o claim ABERTA→CONCLUIDA); **E não** é PAY-10 (recibo tardio em CANCELADA) **E não** é mismatch **E não** é superseded/exceção não resolvida.
⇒ na prática: **"o webhook de sucesso concluiu a venda"** já É a boundary; o recibo PROVIDER nasce como consequência dessa aceitação, não como sua causa.

## §14 Matriz YES/NO
| evento | cria PROVIDER SalePayment? | porquê |
|---|---|---|
| normal matched RECEIVED | **YES** | settlement normal aceito; concludeSaleCore concluiu |
| CONFIRMED depois do mesmo RECEIVED | **NO 2ª row** | mesma OnlinePayment; idempotência UNIQUE(onlinePaymentId) |
| PAY-10 late após cancelamento | **NO** | venda CANCELADA; fato → case, sem recibo normal |
| PAY-13 amount mismatch | **NO** | fail-closed, venda não concluída; fato → case |
| PAY-13b1 charge atualizada → RECEIVED | **YES** se passar as condições normais de aceite | o que importa é o aceite normal final, não a operação UPDATE_VALUE |
| futura superseded attempt recebe | **NO** automático | exceção |
| futuro double provider receipt | **NO** até reconciliar | exceção PAY-12/DATA-030 |

## §15 Ordem de transação (ordering C, provada sobre o fluxo real)
No webhook de sucesso (`payment.service handlePaymentWebhook`, tx atual):
```
1. lock/reler OnlinePayment + Sale (ordem canônica OnlinePayment → Sale, sem inversão)
2. persistir/normalizar o fato do provedor (status RECEIVED/CONFIRMED, paidAt, lastEventRaw)
3. computar payable ANTES de existir o provider SalePayment (readCurrentPayableLocked / snapshot)
4. validação PAY-13 (OnlinePayment.value × payable exigido)
5. claim autoritativo de conclusão (concludeSaleCore: updateMany ABERTA→CONCLUIDA)
6. [dentro de concludeSaleCore, vencedor do claim] revalidar invariantes
7. ensureProviderSalePayment(onlinePayment, saleId, amount=value, method=map(billingType), net/fee=§9)
8. efeitos da conclusão (estoque, fidelidade, outbox) — como hoje
9. commit
```
O recibo PROVIDER é criado **no passo 7**, depois da decisão de aceite (passos 4–5).

## §16 Invariante crítico
**O provider SalePayment recém-criado NÃO participa do cálculo de payable usado para decidir se aquele mesmo recibo é válido.** Como ele nasce no passo 7 (após PAY-13 no passo 4 e o claim no passo 5), o payable de validação (passo 3) só enxerga SalePayments **pré-existentes** (manuais). ⇒ um recibo **não se autovalida**; PAY-13 preserva o valor.

## §17 Payable snapshot
Congelar antes da criação: `currentPayable = basePayable − Σ (SalePayment.amount pré-existentes) − explicitDiscount` (DATA-033/034). A comparação que autoriza usa `OnlinePayment.value`. Após aceite, `totalPaid += value` (consequência pós-validação, §19).

## §18 Split payment (cenário obrigatório)
target 100, manual SP 40 (currentPayable 60), OnlinePayment 60 → aceite (value 60 == currentPayable 60) → **provider SP 60**, `totalPaid` 40→100, conclui. **Não** exigir cobrança do provedor = target cheio. **Nota de implementação:** o PAY-13 atual valida `value` contra o payable **exigido**; para split-online o "exigido" = `currentPayable` (remanescente), não o target cheio — a implementação deve confirmar que PAY-13 compara contra o remanescente (hoje o checkout online paga o valor cheio; split-online é caminho a validar).

## §19 Pagamento cheio do provedor
target 100, local 0, provider 100 → após aceite: `totalPaid=100`, `currentPayable=0`. Consequência **pós-validação**, nunca condição usada retroativamente.

## §20 Coupon / desconto explícito
`settlementTarget = basePayable − explicitDiscount` (DATA-033/034 preservado). O provider SP representa o **valor de settlement efetivo** (o `OnlinePayment.value` cobrado, que já reflete o total a pagar do checkout), não a receita bruta pré-desconto. Regressões: cupom só, desconto explícito só, ambos válidos → o provider SP = value; totalPaid casa o target.

## §21 Overpayment
Se `provider value > currentPayable` ⇒ **NÃO** criar recibo normal; permanece **exceção de reconciliation** (OVERPAYMENT/mismatch conforme o caso). Não materializar recibo normal "para fechar a conta".

## §22 Primitiva de idempotência
`ensureProviderSalePayment(client, { onlinePaymentId, saleId, amount, method, feeAmount, netAmount })`:
- insere com `source=PROVIDER`; idempotência DB = `UNIQUE(onlinePaymentId) WHERE NOT NULL`.
- Repetições: RECEIVED ×10 / CONFIRMED após RECEIVED / webhook concorrente ×20 / recovery+webhook ⇒ **exatamente 1** PROVIDER SalePayment.

## §23 Verificação de conflito (fail-closed, NÃO "ON CONFLICT DO NOTHING" cego)
Ao colidir em `onlinePaymentId`: **buscar a row existente e provar** `source=PROVIDER ∧ saleId==esperado ∧ amount==valor aceito ∧ method==map(billingType) ∧ onlinePaymentId==esperado`. Se qualquer divergência ⇒ **FAIL CLOSED / reconciliation** (não mascarar corrupção/writer inconsistente). Só tratar como no-op idempotente quando a row existente é idêntica ao que seria criado.

## §24 Cardinalidade
`OnlinePayment` concreta: **0..1** SalePayment canônico. `SalePayment`: **0..1** OnlinePayment. Uma Sale pode ter **N** SalePayments e **N** OnlinePayments (futuro). ⇒ o **1:1 é entre os dois registros concretos**, nunca por Sale. `UNIQUE(onlinePaymentId)` materializa isso.

## §25 Criação sem efeitos
Criar o SalePayment PROVIDER **não** dispara estoque/fidelidade/notificação/transição de status — é representação financeira **dentro** do fluxo autoritativo. `concludeSaleCore` permanece a única autoridade de efeitos (idempotente).

## §26 Interação com o detector MANUAL_RECEIPT_UNVERIFIED
A detecção (doc 184, na conclusão) considera **só `source=MANUAL`** para PIX. Row `source=PROVIDER` **nunca** gera `MANUAL_RECEIPT_UNVERIFIED` (é um recibo verificável do provedor). Ajuste: o loop de detecção filtra `method=PIX AND source=MANUAL`.

## §27 Overpayment detector / double-count
Qualquer lógica que soma `SalePayment.amount` passa a incluir rows PROVIDER (correto — são recibos reais). **Guardar contra contar o mesmo recibo 2×** (via OnlinePayment **e** via SalePayment linkado): o agregado de "recibos reconhecidos" deve contar o **SalePayment** (canônico) e **pular** a OnlinePayment que já tem SalePayment linkado. Reconciliation (doc 182) segue **por canal**; com R1 a OnlinePayment com SalePayment-provider passa a ser "representada" — não somar em dobro.

## §28 Reporting
Relatórios baseados em `SalePayment` (formas de pagamento, "a receber") passam a **incluir automaticamente** os recibos do provedor aceitos. `report.service` **não** referencia OnlinePayment ⇒ **sem risco de duplicação** por soma dupla. Nenhum relatório atual soma os dois canais.

## §29 Fechamento da causa-raiz #37
Com R1: provider 98.50 aceito → SalePayment PROVIDER 98.50 → `totalPaid=98.50`. Se a Sale reabrir (`reopenSale`): `currentPayable=0` ⇒ o **cap DATA-034 em `addSalePayment`** nega novo PIX manual 98.50 ("venda já quitada"). ⇒ o double-entry #37 fica **estruturalmente impedido** pelo motor de payable — a mensagem de UX (§42) é secundária, não a defesa primária.

## §30 removeSalePayment (provider)
`source=PROVIDER` ⇒ **removeSalePayment proibido** (BusinessError tipado, ex.: "Recibo do provedor não pode ser removido; trate por conciliação/estorno."), **independente** de existir `PaymentReconciliationCase`. Durável desde a criação.

## §31 Rascunho manual preservado (doc 184)
`source=MANUAL` em Sale ABERTA continua **rascunho corrigível/removível**. R1 não torna todo SalePayment imutável. A regra de remoção passa a considerar: `source` (PROVIDER→bloqueia) **+** lifecycle da Sale (ABERTA + MANUAL → removível) **+** case ancorado durável (doc 184 fail-safe).

## §32 Old-runtime — nova fronteira crítica
Após a migration e **antes** da 1ª row PROVIDER: runtime antigo estruturalmente compatível (default MANUAL). **Após a 1ª `source=PROVIDER`**: o runtime antigo não entende a semântica — e, pior, um `removeSalePayment` antigo (sem checagem de `source`) poderia remover uma row provider-derived após `reopenSale`. ⇒ **`old runtime after first PROVIDER SalePayment = NOT A SEMANTICALLY SAFE BLIND ROLLBACK`** (mesmo bootando). Forward-fix.

## §33 Limite da imutabilidade no DB
`FK onlinePaymentId → OnlinePayment RESTRICT` impede apagar o **pai** (OnlinePayment) enquanto houver SalePayment linkado — **mas não impede apagar o filho** (o SalePayment provider). Além disso `SalePayment.saleId` é `onDelete: Cascade` (apagar a Sale apagaria o SalePayment — embora a Sale tenha RESTRICT dos recon cases). ⇒ a **imutabilidade do recibo provider é, sobretudo, política de runtime** (§30), não garantida por FK. Isso é aceitável dado o boundary forward-fix (§32), mas deve ser explícito; uma defesa DB adicional (ex.: trigger) fica fora do slice mínimo.

## §34 PAY-10
Recibo tardio em Sale CANCELADA: OnlinePayment RECEIVED + `PaymentReconciliationCase` + **NENHUM** provider SalePayment normal. Preservado.

## §35 PAY-13
Mismatch: fato do provedor preservado + case + Sale fail-closed + **NENHUM** provider SalePayment. Regressão dura (o recibo não pode fazer um pagamento inválido parecer válido — garantido por §16).

## §36 PAY-13b1
`UPDATE_VALUE` (recovery/atualização de cobrança) **não** cria SalePayment por si. Só quando a cobrança atualizada é **depois aceita como recibo normal** nasce a row. **Não** associar a operation `UPDATE_VALUE` diretamente ao recibo contábil — o vínculo é sempre à `OnlinePayment` concreta aceita.

## §37 PAY-13b2 (futuro)
Multi-attempt: `OnlinePayment A → SalePayment SA` se A aceita normalmente; `B → SB` se B aceita. Superseded/exceção → sem recibo automático. O link é **sempre à tentativa concreta do provedor**, nunca à "corrente".

## §38 PaymentAdjustment (futuro)
R1 permite `PaymentAdjustment → SalePayment (original) → onlinePaymentId (se provider-derived)`. Assim um **estorno do provedor** se relaciona à tentativa concreta **sem procurar por valor**. Não desenhar Adjustment agora além dessa compatibilidade.

## §39 #104 — migração histórica
#104 = provider receipt normal aceito, Sale CONCLUIDA, 0 SalePayment, sem PAY-10/mismatch, identidade do provedor exata ⇒ **candidato determinístico** a backfill histórico R1 (criar 1 provider SalePayment 9.90 linkado). **NÃO executar** (nem neste GO nem, por default, no primeiro slice — §50).

## §40 #37 — migração histórica
**NUNCA auto-linkar** (por nota/valor/tempo/Sale), mesmo com alta confiança. A row #37 permanece **MANUAL** historicamente. RECEIPT-IDENTITY-01 poderá exigir adjudicação **manual** futura se quisermos registrar a relação.

## §41 Os 41 recon cases
A migration R1 **não** apaga/reclassifica nenhum dos 41. `MANUAL_RECEIPT_UNVERIFIED` permanece histórico; se info futura provar "sem ação necessária", usar resolução auditável futura (não delete/back-edit).

## §42 UI
Distinção visual mínima `MANUAL` vs `PROVIDER` onde operacionalmente útil (ex.: lista de pagamentos da venda / conciliação). O recibo PROVIDER **não** deve parecer "digitado por operador". Não poluir o PDV se irrelevante.

## §43/§44/§45 Estratégia de migration + default + rollout (sem numerar)
**Ordem proposta (aditiva):**
1. `ADD COLUMN source ... NOT NULL DEFAULT 'MANUAL'` (o default popula rows existentes = §5) + `ADD COLUMN onlinePaymentId` nullable.
2. (rows existentes já ficam MANUAL pelo default — backfill implícito, determinístico.)
3. `ADD CONSTRAINT sp_source_shape CHECK (...)`.
4. `CREATE UNIQUE INDEX sp_provider_online_unique ... WHERE onlinePaymentId IS NOT NULL`.
5. `ADD FOREIGN KEY onlinePaymentId → OnlinePayment RESTRICT`.
Tudo aditivo; locks breves (coluna com default é rápida no PG ≥11 com default constante; índice/FK sobre tabela pequena — 160 rows — instantâneo).

**§44 Default:** manter `DEFAULT 'MANUAL'` para compatibilidade de migração/old-runtime, **mas** o novo writer manual (`addSalePayment`) deve informar `source=MANUAL` **explicitamente** (não confiar no default) para que o default possa ser removido no futuro (fase 3) sem esconder um writer esquecido. Rollout em fases: (1) migração com default; (2) runtime novo explícito (manual e provider); (3) futura remoção do default.

**§45 Rollout boundaries:**
- **B1**: schema suporta source/link; todas as rows = MANUAL; nenhuma PROVIDER. Rollback = dropar colunas/CHECK/FK (aditivo) OU rodar runtime antigo (compatível). **Seguro.**
- **B2**: runtime novo começa a criar rows PROVIDER. Rollback cego para runtime antigo = **semanticamente inseguro** (§32); forward-fix.
- **B3**: backfill determinístico opcional do #104. Após ele, #104 tem provider SalePayment; rollback não deve apagá-lo.

## §46 Matriz de testes (design RED→GREEN)
online full payment; online split remainder (com PAY-13-vs-remanescente); coupon; desconto explícito; RECEIVED ×10; RECEIVED+CONFIRMED; webhook concorrente ×20; recovery+webhook; PAY-10 (0 provider SP); PAY-13 mismatch (0 provider SP, fail-closed); PAY-13b1 updated→accepted (1 SP); reopen de Sale provider-paga → addSalePayment negado pelo cap; removeSalePayment de PROVIDER → BusinessError; manual draft add/remove em ABERTA preservado; #37-style double-entry attempt → negado; #104-style provider-only success → 1 provider SP; conflito de onlinePaymentId divergente → fail-closed; MANUAL_RECEIPT_UNVERIFIED não dispara para PROVIDER.

## §47 Lock order / concorrência
Preservar a ordem canônica **OnlinePayment → Sale → OnlinePaymentOperation** (doc 172). O provider SalePayment é filho de **Sale** (write Sale-scoped dentro de `concludeSaleCore`), referenciando `OnlinePayment` só por valor de FK (leitura já feita no passo 1) — **sem** introduzir `Sale → OnlinePayment` novo. Sem inversão. Registrar a ordem final na implementação.

## §48 Atomicidade de falha
Tudo em uma TX: se a inserção do recibo do provedor falhar → **Sale não conclui, 0 estoque, 0 fidelidade, rollback**. Se a conclusão falhar após a inserção → o insert do recibo **rola back junto**. Nenhum estado meio-reconhecido (recibo sem venda aceita, ou venda aceita sem recibo).

## §49 Reporting após rollout parcial
Durante o rollout: **novas** vendas online passam a aparecer no reporting baseado em SalePayment; **#104 continua faltando** (R$9,90) até o backfill B3. Quantificado: 1 venda / R$9,90 de undercount histórico — **não confundir com erro do novo writer**.

## §50 Slice de implementação recomendado
**Slice mínimo (1º GO de implementação):** schema R1 (source+onlinePaymentId+CHECK+UNIQUE+FK) + backfill implícito `source=MANUAL` + writer `ensureProviderSalePayment` no `concludeSaleCore` (fee/net via §9 C→B) + `addSalePayment` explícito `source=MANUAL` + `removeSalePayment` bloqueia PROVIDER + detector MANUAL filtra `source=MANUAL` + regressões DATA-033/034/PAY-13/PAY-10/PAY-13b1 + matriz §46. **SEM** backfill do #104 (fica para um 2º slice) e **SEM** link/anotação do #37. Tudo em STAGING primeiro, depois RC/deploy two-boundary (como schema61).

## §51 Decisões finais
```
R1 schema shape = SalePayment.source enum(MANUAL|PROVIDER) NOT NULL default MANUAL + onlinePaymentId String? + CHECK sp_source_shape + UNIQUE parcial(onlinePaymentId) + FK OnlinePayment RESTRICT
existing SalePayment migration = todas → source=MANUAL (determinístico via default; writer census prova 100% manual)
source default strategy = DEFAULT MANUAL na migração (compat), writer novo explícito, remoção futura do default (3 fases)
provider SalePayment required fields = amount=value(exact), method=map(billingType), source=PROVIDER, onlinePaymentId=OnlinePayment.id, netAmount/feeAmount=§9, receivedAmount=NULL, notes=sistema
provider fee/net semantics = C: Asaas netValue (do payload) preferido → net verídico; B fallback: defaultFeePercentForMethod (estimativa, = cartão manual); NUNCA fee=0/net=gross cego
provider actor semantics = N/A (SalePayment não tem campo de ator); origem expressa por source=PROVIDER + nota
provider method semantics = derivado de OnlinePayment.billingType (PIX→PIX, CREDIT_CARD→CARTAO_CREDITO, BOLETO→OUTRO)
accepted-provider boundary = "webhook de sucesso concluiu a venda" (RECEIVED/CONFIRMED + Sale corrente + PAY-13 ok + claim CONCLUIDA; não PAY-10/mismatch/superseded)
transaction ordering = C (criar recibo no passo 7, após validação PAY-13 [4] e claim [5])
payable snapshot = currentPayable = basePayable − Σ SalePayments pré-existentes − explicitDiscount; comparação usa OnlinePayment.value; provider SP não entra na validação de si mesmo (§16)
ensureProviderSalePayment primitive = insert source=PROVIDER, idempotência UNIQUE(onlinePaymentId)
conflict verification = buscar row existente e provar identidade (source/sale/amount/method/onlinePaymentId); divergência → FAIL CLOSED
relationship cardinality = OnlinePayment 0..1 ↔ 0..1 SalePayment (1:1 entre registros concretos; N:N por Sale)
unique invariant = UNIQUE(onlinePaymentId) WHERE NOT NULL
FK behavior = onlinePaymentId → OnlinePayment ON DELETE RESTRICT
source/type CHECK = (MANUAL ∧ onlinePaymentId NULL) ∨ (PROVIDER ∧ onlinePaymentId NOT NULL)
manual draft behavior = source=MANUAL em ABERTA continua rascunho removível (doc 184)
provider remove behavior = removeSalePayment proibido para source=PROVIDER (BusinessError tipado), independente de case
PAY-10 = NÃO cria provider SP; PAY-13 = NÃO cria (fail-closed); PAY-13b1 = cria só se aceite normal final; PAY-13b2 = 1 SP por OnlinePayment concreto
#104 = backfill determinístico candidato (NÃO executar; 2º slice)
#37 = NUNCA auto-link; permanece MANUAL histórico
existing 41 cases = intocados; resolução auditável futura, nunca delete/back-edit
reporting behavior = SalePayment-based reports incluem provider automaticamente; sem soma dupla (report.service não usa OnlinePayment); guardar recon contra contar OnlinePayment+SalePayment linkados 2×
rollback boundary 1 = schema + rows MANUAL, sem PROVIDER → rollback seguro (aditivo/old-runtime compat)
rollback boundary 2 = após 1ª PROVIDER row → rollback cego inseguro → forward-fix
rollback boundary 3 = após backfill #104 → não apagar a row provider
DB-level immutability limitation = FK RESTRICT protege o PAI (OnlinePayment), não o FILHO (SalePayment); imutabilidade do recibo provider = política de runtime (§30) + boundary forward-fix; defesa DB extra (trigger) fora do slice mínimo
schema design ready = SIM
implementation authorized = NO
recommended implementation slice = §50 (schema+writer+source-aware removal+detector filter+regressions; SEM backfill #104; SEM link #37) em STAGING → RC → deploy two-boundary
```

## §37-prod Produção
**0 mutações.** Read-only (só canary + introspecção de schema/código).

**PARAR. Não implementar. Não criar migration. Não alterar produção. Não alterar os 41 cases. Não backfill #104. Não linkar #37.**
