# 189 — ONLINE RECEIPT MODEL · CHARACTERIZATION — recibo contábil canônico para pagamentos normais do provedor

**Data:** 2026-09-11 · **Produção (read-only):** runtime `2d11f5c`, schema **61**, `PaymentReconciliationCase` 41 BACKFILL / 0 LIVE · **Base:** doc [188](188-RECEIPT-IDENTITY-01-CHARACTERIZATION.md) · **Escopo:** CHARACTERIZATION / ARCHITECTURE DECISION ONLY — 0 código / schema / migration / mutação de prod / alteração dos 41 cases. `implementation authorized = NO`.

## §1 Canary precheck — PASS
recon `origin=LIVE` = **0** · PAY-13a = **0** · PAY-13b1 = **0**. Sem canário natural.

## §2 Pergunta central
Qual é / deveria ser o fato contábil canônico de "o sistema reconhece que recebeu R$X"? Hoje há **dois** fatos por canal, sem entidade única: `SalePayment` (canal manual) e `OnlinePayment RECEIVED` (canal provedor). Este doc decide o modelo-alvo.

## §3 Entidades (pelo código)
- **Sale** = transação econômica/operacional.
- **SalePayment** = **recibo/lançamento contábil LOCAL**, criado só por operador (`addSalePayment` ← PDV/Vendas). `totalPaid = Σ SalePayment.amount` alimenta o motor de quitação.
- **OnlinePayment** = tentativa/cobrança concreta do provedor (Asaas); `RECEIVED/CONFIRMED` = **fato de recibo do provedor** (durável, com `asaasPaymentId`).
- **PaymentReconciliationCase** = exceção para revisão (schema61).
- **CashMovement** = movimento físico de caixa (não ligado a Sale).

## §4 Semântica de campos do SalePayment (hard gate)
- `amount` = valor **bruto** aplicado à venda; **`totalPaid = Σ amount`** (qualquer método). É o número que o motor de payable usa.
- `receivedAmount` = **só DINHEIRO** (dinheiro entregue ≥ amount; troco = received − amount, derivado). Métodos não-dinheiro com receivedAmount → deny.
- `feePercent`/`feeAmount` = taxa; para cartão manual vem de `defaultFeePercentForMethod` (**estimativa**, não taxa liquidada real). `NOT NULL default 0`.
- `netAmount` = `amount − feeAmount` (também estimativa quando a taxa é estimada).
- `method` = escolhido pelo operador.
**Conclusão-chave:** `amount` é bruto e é a base do settlement; `fee/net` **já são estimativas hoje** (cartão manual), não fatos liquidados.

## §5/§30 Dependências de totalPaid / payable (CRÍTICO)
- `recomputeSaleTotals` (:359): `totalPaid = Σ SalePayment.amount`; `netAmount total = totalPaid − Σ fees`; persiste `Sale.totalPaid`.
- `readPayableState` (:439): `currentPaid = Σ SalePayment.amount`; `basePayable = Σ itens − cupom` (nunca de totalPaid); `remaining = basePayable − currentPaid`.
- `addSalePayment` (:633): nega se `remaining ≤ 0` (quitada) ou `amount > remaining` (**cap DATA-034**).
- `assertSaleSettledForCompletion` (:911): conclusão MANUAL exige `currentPaid ≥ target` e nega `currentPaid > target`.
- Dashboard "a receber" (:142): `Σ max(0, totalRevenue − totalPaid)`.
**Impacto de criar um SalePayment provider-derived:** subiria `totalPaid` de 0→bruto para vendas online. A **decisão de conclusão online** (`concludeSaleCore` direto) é tomada por `OnlinePayment RECEIVED`, **não** por `totalPaid` — logo criar o recibo **depois** do claim, na mesma TX, não altera a decisão. Mas muda `totalPaid` daí em diante (bom p/ reporting; e ativa o cap contra double-entry).

## §6 Fluxo online normal (boundaries)
```
OnlinePayment ACTIVE → webhook RECEIVED/CONFIRMED → validação de valor (PAY-13)
→ persistência do fato do provedor → concludeSaleCore (claim ABERTA→CONCLUIDA)
→ estoque → fidelidade → outbox
```
Ponto onde um recibo contábil poderia nascer **sem** alterar a decisão de validade: **dentro da TX de `concludeSaleCore`, DEPOIS do claim atômico bem-sucedido** (a venda já foi aceita como concluída), antes do commit.

## §7/§8 Boundary do recibo aceito (predicado conceitual)
`provider fact aceito como settlement normal` sse: status do provedor é financeiramente recebido **E** pertence a fluxo de Sale ativo/corrente **E** valor casa a semântica de settlement (PAY-13 ok) **E** **não** é PAY-10 (recibo tardio em cancelada) **E não** é PAY-13 mismatch **E não** é superseded/exceção. Hoje esse predicado é **exatamente** o que faz `concludeSaleCore` concluir a venda online (RECEIVED + venda ABERTA vira CONCLUIDA; mismatch/cancelada não concluem). ⇒ a boundary já existe: **"a venda foi concluída pelo fluxo do provedor"**.

## §9–§13 Opção R1 — SalePayment como recibo canônico
Sucesso online aceito → cria `SalePayment` automaticamente (`source=PROVIDER`, `onlinePaymentId`).
- **§10 ordering = C**: validar/concluir primeiro; criar o recibo **na mesma TX, após o claim de conclusão, antes do commit** → nunca precede a aceitação, nunca altera o payable usado na decisão, nunca deixa venda concluída-sem-recibo ou recibo-sem-venda.
- **§11 idempotência**: webhook repetido/concorrente → no máx 1 provider SalePayment; invariante DB = `UNIQUE(onlinePaymentId)` (cardinalidade 1:1 no sucesso normal).
- **§12 delete/reopen**: provider SalePayment nasce **committed** → `removeSalePayment` deve distinguir `source=MANUAL` (rascunho removível) de `source=PROVIDER` (durável, nunca vira rascunho); não depender só de existir case.
- **§13 fee/net**: no RECEIVED sabemos o **bruto** (`OnlinePayment.value`); a taxa Asaas real liquida depois. Mas o sistema **já usa estimativa** para cartão manual (`defaultFeePercentForMethod`) → um provider SalePayment com taxa estimada é **consistente** com o comportamento atual (não é blocker). Alternativa: taxa 0 até liquidação e ajuste posterior — decisão de design.
- **§21 bônus**: com `totalPaid=bruto`, o **cap DATA-034 passa a NEGAR** o double-entry manual (#37) estruturalmente.

## §14/§15 Opção R2 — manter fontes separadas + read model normalizado
`SalePayment` (manual) e `OnlinePayment` (provedor) permanecem; reporting usa um read-model "recibos reconhecidos por canal".
- **PRO**: zero mudança no motor de payable/settlement (DATA-033/034 intocado); sem fabricar fee/net; OnlinePayment segue como fato único do provedor.
- **CON (§15)**: **todo** relatório/consulta de "recebido" precisa passar a usar o read-model (union por canal), nunca `Σ SalePayment` — invasivo e propenso a esquecimento; o problema de identidade (#37) **persiste** (o read-model precisa marcar pares coexistentes p/ não somar em dobro); **NÃO** previne o double-entry manual (totalPaid segue 0 → cap não dispara); PaymentAdjustment/refund fica com **duas** entidades-fonte (SalePayment vs OnlinePayment) = âncora ambígua.

## §16/§17 Opção R3 — PaymentReceipt dedicado
Ledger canônico `PaymentReceipt` (fontes MANUAL_SALE_PAYMENT / PROVIDER_ONLINE_PAYMENT); SalePayment/OnlinePayment viram origem.
- Semanticamente limpo, mas **maior blast** (nova tabela + migração + reescrita de todo reporting/adjustment). **§17 não é melhor por elegância**: R1 já representa o fato com blast menor (reaproveita SalePayment, que os reports e o motor de payable já consomem). R3 só se justificaria se R1/R2 não pudessem representar o fato com segurança — e podem. ⇒ **R3 descartado.**

## §18/§19 Reporting undercount (quantificado)
`report.service` (relatório de formas de pagamento, dashboard "a receber", etc.) usa **só `SalePayment`**. Online-only concluídas ficam de fora.
**Census prod:** vendas CONCLUIDA com OnlinePayment RECEIVED e **0 SalePayment** = **1** (#104), **bruto omitido = R$ 9,90**. (Só existem 3 OnlinePayments em toda a prod — o canal online é praticamente não-usado; 158 concluídas são quase todas manuais.) ⇒ o undercount é **material apenas conceitualmente**, não financeiramente relevante hoje; não há urgência.

## §20 Both-representation census
Único par (SalePayment + OnlinePayment RECEIVED) = **#37** (strongly correlated / não-provado, doc 188). Não assumir que seguirá único quando o online crescer.

## §21 Causa-raiz do double-entry manual
Como o sucesso online deixa `totalPaid=0`, `remaining = basePayable` permanece cheio ⇒ um operador que **reabra** a venda (`reopenSale`, CONCLUIDA→ABERTA, bloqueada só por NFC-e) e chame `addSalePayment` **consegue** lançar um PIX manual do valor cheio, mesmo o provedor já tendo recebido (o motor pensa que localmente está "não pago"). **Sim, é possível hoje.** R1 fecha isso (cap); R2 não.

## §22 Guard de UX (caracterização)
Guard futuro: `addSalePayment` ao ver `OnlinePayment` RECEIVED/CONFIRMED na Sale → políticas possíveis: bloqueio duro / override ADMIN / "recibo adicional independente" explícito / forçar fluxo de conciliação. Não pode bloquear split/adicional legítimo sem caminho explícito. **Sob R1 o guard é quase redundante** (cap já nega); ainda útil como mensagem clara. Não implementar.

## §23 Exceções do provedor — criam recibo canônico normal?
```
normal matched RECEIVED         = SIM (única que vira recibo aceito)
PAY-10 late after cancellation  = NÃO (venda cancelada; fato preservado como case, sem recibo normal)
PAY-13 amount mismatch          = NÃO (fail-closed, venda não concluída; case, sem recibo)
PAY-13b1 updated charge → RECEIVED = SIM se terminar como settlement normal aceito
future superseded receipt       = NÃO (exceção)
future double provider receipt  = NÃO (exceção → PAY-12/DATA-030)
```
Validado pelo modelo: só o **settlement normal aceito** (o que já conclui a venda) cria recibo; exceções nunca.

## §24 Relação com os 41 cases
Se o modelo futuro provar informação nova sobre um `MANUAL_RECEIPT_UNVERIFIED` (ex.: era representação de um OnlinePayment), **anotar/resolver depois — nunca reescrever/apagar**. #37 permanece 0 cases. Nesta characterization: só impacto identificado.

## §25 Dependência do PaymentAdjustment
Adjustment/refund precisa responder "qual recibo está sendo ajustado?". **R1** dá **âncora única** (`SalePayment`, manual ou provider, com `onlinePaymentId` p/ o refund do provedor) → menos ambíguo. **R2** deixa duas fontes (ambíguo). **R3** teria âncora única mas com custo alto. ⇒ R1 é o que torna Adjustment mais limpo.

## §26 CASH
CASH permanece `SalePayment` manual + `CashMovement` (caixa físico). Nenhuma opção deve deformar isso; R1 não muda o CASH (só adiciona `source=PROVIDER` para online). R3 duplicaria fatos de caixa sem necessidade.

## §27/§28 Split payments / cardinalidade
Split legítimo (manual A + manual B + provider C) deve continuar possível: sob R1 são 3 `SalePayment` (2 MANUAL + 1 PROVIDER), somando corretamente em `totalPaid`. Evitar "mesmo recibo do provedor 2×" = `UNIQUE(onlinePaymentId)`. **Cardinalidade OnlinePayment ↔ SalePayment(provider) = 1 ↔ 1** no sucesso normal (schema61); futura multi-attempt (PAY-13b2) = cada OnlinePayment concreto → seu próprio provider SalePayment (nunca ligar ao "corrente").

## §29 Identidade do provedor
`OnlinePayment.id` / `asaasPaymentId` / `externalReference` permanecem a identidade da tentativa do provedor; o recibo canônico (SalePayment provider) **referencia** via `onlinePaymentId`, nunca substitui/sobrescreve.

## §31 PAY-13
Invariante duro: a representação contábil **não pode** fazer um pagamento inválido do provedor parecer válido retroativamente. Sob R1 isso é garantido porque o provider SalePayment só nasce **depois** da conclusão aceita (que já exige PAY-13 ok); mismatch não conclui → não cria recibo.

## §32 Loyalty / stock
Criar o recibo canônico **não** aplica estoque/fidelidade — esses efeitos continuam idempotentes em `concludeSaleCore`. Evitar segunda fonte de side-effects (o provider SalePayment é criado na mesma TX mas é puramente contábil).

## §33 Migração histórica
- **#104**: sob R1, representação histórica seria **determinística** (1 venda, bruto conhecido, OnlinePayment RECEIVED) — mas **não fazer** nesta characterization.
- **#37**: **nunca** auto-linkar por valor/nota/tempo. Ambíguo → tratamento manual futuro.
- Demais: sem OnlinePayment → sem migração.

## §34 Migração de reporting
Sob R1, a correção do reporting é **imediata via novo writer** (novas vendas online passam a ter SalePayment provider) + backfill determinístico opcional para #104. Janela de undercount de vendas online antigas sem backfill = 1 venda / R$9,90 (desprezível). Sob R2, exigiria read-model em todas as queries.

## §35 Delete / imutabilidade
Provider SalePayment = **história financeira durável** (DATA-016 / doc 184): não apagar em `reopenSale`/correção/cancelamento. `removeSalePayment` deve bloquear `source=PROVIDER` (além do fail-safe de case ancorado já existente).

## §36 Impacto de schema (estimativa, sem numerar migration)
**R1**: `SalePayment.source` (enum MANUAL|PROVIDER, default MANUAL) + `SalePayment.onlinePaymentId` (nullable, FK RESTRICT, UNIQUE quando non-null) + 1 índice. Writers: `concludeSaleCore`/webhook cria provider SP; `removeSalePayment` bloqueia PROVIDER; detecção MANUAL_RECEIPT_UNVERIFIED exclui PROVIDER; recon `ensureManualUnverifiedCase` só para `source=MANUAL`. Reports: já consomem SalePayment (passam a incluir online automaticamente). Backfill: só #104 (determinístico), opcional.
**R2**: sem schema no core; read-model normalizado + (ainda) link explícito p/ #37; reescrita de todas as queries de "recebido".
**R3**: nova tabela + FKs + migração + reescrita ampla.

## §37 Impacto de rollback
Prod já tem schema61 + 41 cases duráveis ⇒ nenhum rollback cego que perca história financeira. R1 adiciona boundary: após o 1º provider SalePayment, o runtime antigo (sem `source`/`onlinePaymentId`) veria a coluna nova ignorada (aditivo) mas não distinguiria PROVIDER de MANUAL no `removeSalePayment` → mesma classe de degradação semântica do doc 184; forward-fix.

## §38 Arquitetura recomendada — **R1**
**R1 — `SalePayment` torna-se o recibo contábil canônico para settlements manuais + do provedor aceitos** (`source=MANUAL|PROVIDER`, `onlinePaymentId?`). Razões: (1) responde literalmente à pergunta central — **uma** entidade de recibo para todos os canais; (2) reporting fica correto **sem reescrever** relatórios (já leem SalePayment); (3) **fecha estruturalmente** o double-entry manual (#37) via o cap DATA-034; (4) dá **âncora única** para PaymentAdjustment/refund (com `onlinePaymentId` para o refund do provedor); (5) split/CASH naturais; (6) fee/net estimados são consistentes com o cartão manual atual; (7) blast menor que R3 e menos invasivo que R2 (que tocaria todas as queries). **Condição de segurança da implementação (GO futuro):** criar o provider SalePayment **estritamente após** a decisão de conclusão aceita, na mesma TX, gated pelo predicado §7/§8, idempotente por `UNIQUE(onlinePaymentId)`, durável (`removeSalePayment` bloqueia PROVIDER), excluído da detecção MANUAL, provando **zero regressão** em DATA-033/034/PAY-13/PAY-13a/PAY-13b1 (o recibo nunca precede/altera a validação). **Não urgente** (volume online ~nulo hoje) — pode ser sequenciado após findings de maior prioridade.

## §39 Consequência para RECEIPT-IDENTITY-01
`RECEIPT-IDENTITY-01 = READY FOR DESIGN` — o link estrutural `SalePayment.onlinePaymentId` (L1) é **parte intrínseca de R1** (creation-time, nunca por valor). Não declarado FIXED (é characterization).

## §40 Autorização
`implementation authorized = **NO**` (mesmo com R1 escolhido).

## ENTREGA
```
production baseline = 2d11f5c / schema61 / 41 BACKFILL / 0 LIVE; canários 0/0/0; 0 mutação
SalePayment field semantics = amount(bruto, base do totalPaid) / receivedAmount(só DINHEIRO, troco derivado) / feeAmount(estimada, default 0) / netAmount(amount−fee, estimada) / method(operador)
OnlinePayment receipt semantic = fato de recibo do provedor (RECEIVED/CONFIRMED), durável, asaasPaymentId
normal online success flow = webhook RECEIVED → concludeSaleCore conclui (0 SalePayment hoje)
accepted-provider-receipt boundary = já existe = "venda concluída pelo fluxo do provedor" (RECEIVED+ABERTA→CONCLUIDA; mismatch/cancelada não)
totalPaid dependencies = recomputeSaleTotals/readPayableState/cap DATA-034/assertSaleSettled/dashboard "a receber"
currentPayable impact = criar provider SP sobe totalPaid; seguro se criado APÓS o claim (não altera a decisão)
concluded online-only census = 1 (#104, R$9,90 omitido do reporting)
both-representation census = 1 (#37, strongly correlated/unproven)
reporting undercount = R$9,90 (1 venda) — desprezível hoje
#37 root cause = online deixa totalPaid=0 → remaining cheio → reopen+addSalePayment permite PIX manual do valor cheio
manual double-entry still possible = SIM hoje (via reopenSale→addSalePayment)
R1 = SalePayment canônico (source MANUAL|PROVIDER + onlinePaymentId) — RECOMENDADO
R1 fee/net issue = não-blocker (estimativa como cartão manual)
R1 transaction ordering = C (após claim de conclusão, mesma TX, antes do commit)
R1 DATA-033/034 impact = totalPaid sobe p/ bruto; seguro se pós-claim; ativa cap contra double-entry
R2 = manter separado + read-model — rejeitado (invasivo em todas as queries; não fecha double-entry; refund ambíguo)
R2 identity problem = precisa link explícito mesmo assim
R3 = PaymentReceipt dedicado — rejeitado (maior blast, sem ganho sobre R1)
R3 justification = nenhuma (R1 representa o fato com segurança e menor blast)
split-payment impact = R1 = múltiplos SalePayment (MANUAL+PROVIDER) somam ok; UNIQUE(onlinePaymentId) evita duplo provider
PAY-10 = NÃO cria recibo; PAY-13 = NÃO cria recibo (fail-closed); PAY-13b1 = SIM se settlement normal; PAY-13b2 futuro = 1 provider SP por OnlinePayment concreto
PaymentAdjustment impact = R1 dá âncora única (SalePayment + onlinePaymentId) → refund menos ambíguo
preferred architecture = R1
relationship/link required = SIM (SalePayment.onlinePaymentId, parte de R1)
relationship cardinality = OnlinePayment ↔ provider SalePayment = 1:1 (sucesso normal); nullable/UNIQUE-non-null/FK RESTRICT
historical migration = só #104 determinístico (opcional); #37 nunca auto-linkar
#104 migration classification = deterministic (não fazer agora)
#37 migration classification = ambiguous / never auto-link
reporting fix concept = imediato via writer (R1); backfill #104 opcional
manual-entry UX guard concept = sob R1 quase redundante (cap nega); mensagem clara opcional
schema impact = R1 = +source enum, +onlinePaymentId FK/UNIQUE, +índice; writers/detecção/removeSalePayment; reports já ok
rollback impact = aditivo; runtime antigo não distingue PROVIDER no removeSalePayment → forward-fix (classe doc 184)
RECEIPT-IDENTITY-01 adjudication = READY FOR DESIGN (link L1 = parte de R1)
implementation authorized = NO
recommended next GO = "PAY-12/DATA-030 — R1 ONLINE RECEIPT DESIGN (schema + creation-time link + regression proof DATA-033/034/PAY-13)" — quando priorizado; volume online ~nulo torna não-urgente
```

**PARAR. Não implementar. Não alterar schema. Não alterar os 41 cases.**
