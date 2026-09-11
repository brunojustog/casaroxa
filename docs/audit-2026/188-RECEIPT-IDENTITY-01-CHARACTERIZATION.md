# 188 — RECEIPT-IDENTITY-01 · CHARACTERIZATION — SalePayment ↔ OnlinePayment: mesma moeda ou recibos distintos?

**Data:** 2026-09-11 · **Produção (read-only):** runtime `2d11f5c`, schema **61**, `PaymentReconciliationCase` 41 BACKFILL / 0 LIVE · **Escopo:** CHARACTERIZATION ONLY — 0 código / 0 schema / 0 migration / 0 mutação de prod / 0 alteração dos 41 cases.

## §36 Canary precheck — PASS
recon `origin=LIVE` = **0** · PAY-13a natural = **0** · PAY-13b1 natural = **0**. Sem canário natural.

## §1 Resposta à pergunta central
Quando uma Sale tem **SalePayment + OnlinePayment RECEIVED**: **C — não é determinável só pelos dados atuais que sejam a MESMA moeda**, e arquiteturalmente as duas linhas são de **tipos diferentes** (recibo local manual vs fato do provedor). No único caso real de prod (#37) a evidência (nota do operador + valor + canal) indica **alta confiança de mesma moeda representada duas vezes**, mas **sem prova estrutural** (não há txid/e2e ligando). Nunca inferir por valor/tempo/Sale isoladamente.

## §2 Semântica (provada pelo código)
- **`SalePayment` = recibo/lançamento contábil LOCAL, criado por um operador.** É uma mistura: declaração de instrumento (`method`) + recibo contábil local (`amount`/`netAmount`/`fee`) + entrada operacional (PDV/Vendas). **NÃO** é fato de settlement do provedor e **NÃO** é derivado de contexto do provedor.
- **`OnlinePayment` = cobrança/tentativa concreta do provedor (Asaas).** `RECEIVED/CONFIRMED` = **fato de recibo do provedor**.

## §3 Writer census — SalePayment (repo inteiro)
**Único criador em runtime: `sales.service.ts:658` dentro de `addSalePayment`.** Nenhum outro `salePayment.create/createMany/upsert` em `src/` (demais matches = docs/tests/backfill). `delete` só em `removeSalePayment` (:707). Chamadores de `addSalePayment`: **apenas** `addSalePaymentAction` (server action) ← UI `SalePaymentsEditor.tsx` (/vendas) e `PdvClient.tsx` (/pdv). ⇒ **SalePayment nasce SÓ de ação manual de operador.** Estado da Sale exigido = **ABERTA** (`ensureEditable`); método/amount/fee = fornecidos pelo operador (não do provedor).

## §4 Writer census — OnlinePayment RECEIPT
`payment.service.ts` transiciona `OnlinePayment.status` (webhook/recovery/PAY-13). Importa **`concludeSaleCore`** (linha 46) — **não** importa `addSalePayment`. O path de sucesso do webhook (`handlePaymentWebhook`, ~1234) chama `concludeSaleCore(tx, sale.id, {})`. **Nenhum path do provedor cria SalePayment**; apenas muda `OnlinePayment.status` e conclui a Sale.

## §5 Fluxo online PIX normal (prova principal)
```
checkout → OnlinePayment claim/create (payment.service) → Asaas PIX
→ webhook PAYMENT_RECEIVED → OnlinePayment.status=RECEIVED
→ concludeSaleCore(tx, saleId, {})  [claim ABERTA→CONCLUIDA + baixa estoque + fidelidade + (doc184) detecção MANUAL]
→ FIM
```
**Em nenhum ponto um SalePayment é criado.** Confirmado em prod por **#104** (OnlinePayment RECEIVED 9.90, Sale CONCLUIDA, **0 SalePayment**).

## §6 `concludeSaleCore` — cria SalePayment?
**NÃO.** O corpo (`sales.service.ts` ~810–890) faz `sale.updateMany(ABERTA→CONCLUIDA)`, `stockMovement.create`, `applyEarnForSale`, e (doc 184) detecção idempotente de `MANUAL_RECEIPT_UNVERIFIED` sobre SalePayments **já existentes** — nunca cria SalePayment. O único `salePayment.create` do repo é `addSalePayment`.

## §7 Origem do `method`
Como o fluxo online **não** cria SalePayment, **não existe** SalePayment com `method` derivado do provedor. Todo `SalePayment.method` (PIX/CARD/CASH) é **escolhido pelo operador** na UI. Em #37, `method=PIX` foi a escolha manual do operador (não veio do Asaas).

## §8 Relação estrutural atual
Confirmado em prod: `SalePayment` **não tem** `onlinePaymentId`; `OnlinePayment` **não tem** `salePaymentId`. **Nenhuma FK/coluna de correlação.** A única "relação" hoje é `mesma Sale` + inferência por valor/tempo/método — **insuficiente para identidade**.

## §9/§10 Production census (read-only) — TODAS as OnlinePayment (n=3)
| Sale | OnlinePayment | SalePayment(s) | classificação |
|---|---|---|---|
| **#37** CONCLUIDA | RECEIVED 98.50 PIX, paidAt 14:26:15, created 14:25:00 | PIX 98.50 (net 98.50, fee 0), created **16:53:50** (+2h27), nota "PIX recebido na chave (pedido do site)" | **strongly correlated / high-confidence mesma moeda (nota+valor+canal), NÃO estruturalmente provado** |
| **#80** CANCELADA | OVERDUE 56.90, sem paidAt | nenhum | não-pago; fora do escopo (provider sem receipt) |
| **#104** CONCLUIDA | RECEIVED 9.90, paidAt 20:20:36 | **nenhum** | **online-only normal** (prova que sucesso online não cria SalePayment) |

**Sales com AMBOS (SalePayment + OnlinePayment RECEIVED/CONFIRMED) em prod = exatamente 1 (#37).**

## §11 #37 deep dive
Timeline: Sale criada 14:24:46 → OnlinePayment criada 14:25:00 → **RECEIVED 14:26:15 → Sale CONCLUIDA 14:26:15** (pelo fluxo online, sem SalePayment). **2h27 depois**, às **16:53:50**, um operador criou manualmente um `SalePayment` PIX 98.50 com nota *"PIX recebido na chave (pedido do site)"*. ⇒ **O SalePayment NÃO foi criado pelo fluxo de sucesso online** (foi criado por ação manual, horas depois). O finding, para #37, é: **"a mesma moeda foi representada duas vezes (fato do provedor + lançamento manual do operador) SEM vínculo estrutural"** — porém a prova de "mesma moeda" vem da **nota humana + valor + canal**, não de identidade estrutural (sem txid/e2e). Classificação: **strongly correlated / high-confidence, NÃO determinístico.**

## §12 Representação ≠ dinheiro
Reafirmado: **duas linhas ≠ dois recibos**; **1 SalePayment + 1 OnlinePayment ≠ pagamento duplo automático**. #37 é representação dupla do MESMO dinheiro (não dois recebimentos). Nenhum relatório/refund pode somar os canais sem semântica de identidade.

## §13 Reporting census
`report.service.ts` referencia **apenas SalePayment** (`:857`), **nunca OnlinePayment**. ⇒ **NÃO há double-count** (não soma os canais). **Efeito colateral (gap separado, não este finding):** recibos **online-only** (ex.: #104) **não têm SalePayment** ⇒ ficam **invisíveis** aos totais por método baseados em SalePayment (UNDERcount de recebimentos online). Não alterado.

## §14 Reconciliation census
Schema61 (doc 182) agrega **por canal**, nunca soma cega; os 41 cases não somam SalePayment+OnlinePayment. **#37 = 0 cases** (excluído por ambiguidade). Não alterado.

## §26 Fees / correspondência
`OnlinePayment.value` (bruto) ↔ `SalePayment.amount` (bruto). Em #37: 98.50 ↔ 98.50; SP `netAmount`=98.50, `fee`=0 (operador não registrou taxa Asaas). **Comparar `value` com `amount`, nunca com `netAmount`.**

## §15–§18 Modelo de link (avaliação conceitual, sem escolher implementar)
- Cardinalidade REAL hoje: o sistema cria os dois **independentemente** (online→só OnlinePayment; manual→só SalePayment). Um par coexistente é **excepcional** (double-entry manual, #37). Não há caminho em que o sistema crie ambos para o mesmo recibo.
- Se um dia houver link: **L1 `SalePayment.onlinePaymentId` nullable, UNIQUE quando non-null, FK RESTRICT** é o mais natural (o SalePayment é a representação contábil local do recibo do provedor concreto). L2 (inverso) e L3 (tabela) não se justificam (1:1 no máximo; manual sempre NULL). **Não escolher/implementar agora.**

## §19/§20/§22/§23 Invariantes que qualquer link futuro teria de respeitar
- **§19 manual** (PIX manual/CASH/CARD/split) ⇒ `onlinePaymentId = NULL` válido (nunca forçar provider identity onde não existe).
- **§20 OnlinePayment RECEIVED sem SalePayment** é legítimo e comum (online-only #104; PAY-10 tardio; PAY-13 mismatch) ⇒ link jamais pode presumir que todo recibo do provedor vira contabilidade normal.
- **§22 PAY-10** (recibo tardio em Sale CANCELADA): não cria SalePayment (correto); link não pode transformar em pagamento normal aceito.
- **§23 PAY-13** (mismatch, Sale não concluída/fail-closed): não cria SalePayment; link não pode auto-criar recibo contábil sob revisão.
- **§24 PAY-13b2** (futuro multi-attempt): link teria de amarrar ao **id concreto** do provedor, nunca ao "corrente"; preservar lineage.
- **§29 creation-time link** seria o ideal — **mas impossível no fluxo online atual, que não cria SalePayment**. Exigiria primeiro decidir se sucesso-online deve criar um recibo local.
- **§30 concorrência**: se 1:1, UNIQUE(onlinePaymentId) como defesa; webhook repetido/concorrente já é idempotente (DATA-006).
- **§27/§28 backfill**: proibido linkar por valor. Historicamente só #37 é candidato, e apenas por nota/valor (**não determinístico**) ⇒ **nenhum backfill automático de link**.

## §34/§35 Impacto nos 41 cases existentes
Se um link futuro provar que algum `MANUAL_RECEIPT_UNVERIFIED` era representação de um OnlinePayment: **não reescrever/apagar** o case — futuramente **anotar/resolver**. #37 permanece **0 cases** (a exclusão foi correta: agora reforçada pela evidência de double-entry). Nesta characterization: **impacto apenas identificado, nada alterado.**

## §38 Decisões finais
```
SalePayment semantic = recibo/lançamento contábil LOCAL, criado só por operador (PDV/Vendas); nunca provider-derived
normal online payment creates SalePayment = NÃO
  creation path = webhook RECEIVED → concludeSaleCore (conclui a Sale, 0 SalePayment)
OnlinePayment RECEIVED without SalePayment allowed = SIM (normal #104; PAY-10; PAY-13)
#37 classification = strongly correlated / high-confidence mesma moeda (nota+valor+canal), NÃO estruturalmente provado
structural identity currently exists = NÃO (sem onlinePaymentId/salePaymentId/FK)
same-money proof available = NÃO determinístico (só correlação valor+nota)
preferred link model = L1 (SalePayment.onlinePaymentId nullable, UNIQUE non-null, FK RESTRICT) — SE algum dia
relationship cardinality = no máx 0..1 ↔ 0..1; hoje criados independentemente (par = exceção/double-entry)
nullable = SIM · unique = SIM (quando non-null) · FK = RESTRICT
creation-time linking possible = NÃO no fluxo online atual (não cria SalePayment)
historical deterministic backfill possible = NÃO (só #37, não determinístico)
reporting currently double-counts = NÃO (usa só SalePayment; online-only é UNDERcount — gap separado)
reconciliation currently double-counts = NÃO (por canal; #37 = 0 cases)
PAY-10 impact = nenhum (não cria SalePayment); link não pode "normalizar" recibo tardio
PAY-13 impact = nenhum (não cria SalePayment; fail-closed); link não pode auto-criar recibo sob revisão
PAY-13b2 impact = link teria de amarrar ao id concreto do provedor, preservar lineage
refund model impact = link (futuro) permitiria refund provedor↔OnlinePayment↔SalePayment↔PaymentAdjustment sem inferir por valor
schema change required = SIM se implementado (coluna nullable + índice único + FK) — NÃO autorizado aqui
RECEIPT-IDENTITY-01 adjudication = D (evidência insuficiente / sem implementação agora)
implementation authorized = NO
recommended next GO = ver §39
```

## §39 Adjudicação — escolha: **D**
**D. A evidência atual é insuficiente para implementar um link; nenhuma implementação agora.**
Justificativa: (1) o fluxo de sucesso online **não cria SalePayment** ⇒ não existe hoje "recibo normal de sucesso" a linkar em creation-time; (2) o único par de prod (#37) é um **double-entry manual histórico**, ligável só por nota/valor (não determinístico) — proibido linkar por valor (§28); (3) `same-amount` não é prova (§12). A pergunta anterior — "vincular SalePayment↔OnlinePayment?" — é **downstream** de uma decisão de modelo maior: **sucesso-online deveria criar um recibo local?** (hoje não cria ⇒ relatórios por SalePayment são cegos a recebimentos online-only como #104; e a ausência é o que permite o double-entry manual do #37). Enquanto essa decisão não for tomada, um link não tem o que popular. (Se ela for "sim, criar recibo local no sucesso online", a forma correta passa a ser **C** com link L1 em creation-time — mas isso é design futuro, não este GO.)

**RECEIPT-IDENTITY-01 = permanece OPEN.** `implementation authorized = NO`.

**Recommended next GO:** "ONLINE RECEIPT MODEL — CHARACTERIZATION" — decidir se um recibo local (SalePayment ou equivalente) deve nascer no sucesso online (resolve o UNDERcount de reporting online-only e remove a causa-raiz do double-entry manual do #37), e só então adjudicar o link estrutural L1 (creation-time, nunca por valor). Em paralelo, um guard de UX/operador para impedir lançar manualmente um PIX que o Asaas já recebeu (causa-raiz operacional do #37) — sem tocar nos 41 cases nem em PaymentAdjustment/refund.

## §37 Produção
**0 mutações.** Todo este GO foi read-only.

**PARAR. Não implementar. Não alterar schema. Não alterar os 41 cases.**
