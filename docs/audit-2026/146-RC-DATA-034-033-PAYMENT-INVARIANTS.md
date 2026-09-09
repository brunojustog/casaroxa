# 146 — RC DATA-034 + DATA-033/033a · Invariantes de pagamento (release candidate sobre `ee312f1`)

**Data:** 2026-09-08 (gates) · 2026-09-09 (artefato e suíte final; o build foi interrompido por desligamento do PC e retomado sem rebuild) · **Branch:** `rc/data-034-033` (= `fix/data-034-033`, head `ba68aa1`, worktree `F:\tmp\rcx-kds2`) · **Runtime RC:** `51b2de3` (filho direto de prod `ee312f1`; branch `fix/data-034-033-rt`) · **Base prod:** `casa-roxa-gestao:release-20260908-kds02-ee312f1`, schema 57 · **Doc de implementação:** 145 (semântica aprovada: `basePayable = totalRevenue − couponDiscount`, `settlementTarget = basePayable − explicitDiscount`, Decimal) · **Modo:** RC build congelado + gates; **0 deploy, 0 migration, 0 mutação de dados, 0 remediação de históricos** · **Veredito:** §21.

Nenhum nome/telefone de cliente neste documento; registros só por número interno.

## 1. Base e runtime exatos

| Prova | Valor |
|---|---|
| `git merge-base 51b2de3 ee312f1` / `51b2de3^` | `ee312f1` / `ee312f1` |
| Prod (20:47:45Z, read-only) | `release-20260908-kds02-ee312f1`, `/app/COMMIT commit=ee312f1 lock_sha256=08bde82c…d275`, restarts 0, 57 migrations / pending 0 |
| Schema | `git diff ee312f1 51b2de3 -- prisma` vazio; 57 diretórios de migration = prod |
| Delta runtime | **5 arquivos, +212 / −17** |
| Árvore da branch vs runtime | `git diff 51b2de3 ba68aa1 -- src ':!*.test.ts'` vazio (só testes/docs acima de R) |

## 2. Manifest (5 arquivos, nenhum extra)

| Arquivo | Delta | Papel |
|---|---|---|
| `src/domain/payable.ts` | +57 (novo) | helpers puros do valor devido |
| `src/server/services/sales.service.ts` | +120 / −13 | `lockSaleForUpdate`, `readPayableState`, cap em `addSalePayment`, S2, guarda retroativa em `removeSaleItem`/`updateSaleItem`, F1.2 por `settlementTarget` |
| `src/server/services/payment.service.ts` | +3 / −1 | `initiateSalePayment` cobra `computeBasePayable` |
| `src/components/sales/SalePaymentsEditor.tsx` | +44 / −3 | Restante / Venda quitada; "Valor recebido" + troco só em DINHEIRO |
| `src/app/(app)/vendas/[id]/page.tsx` | +1 | passa `basePayable` ao editor |

## 3. Contrato dos helpers (unit `src/domain/payable.test.ts` 6/6)

`revenue 50 · coupon 10 → basePayable 40`; `base 40 · explicit 0 → target 40`; `base 40 · explicit 10 → target 30`; `47.95 − 0 → 47.95`; remaining `50 − 49.99 → 0.01`; troco `50 − 33 → 17`. Fail-closed (`PayableError` → `BusinessError` no service): `coupon < 0`, `explicit < 0`, `coupon > revenue` ("cupom … maior que o valor da venda"), `explicit > basePayable` ("desconto … maior que o valor devido"), `received < amount`.

## 4. `totalDiscount` não é autoridade

`payable.ts` não referencia `totalDiscount`; `readPayableState` lê **itens, cupom e pagamentos** (nunca `totalPaid`/`totalDiscount` do cache); o cap, o `remaining` e o `settlementTarget` derivam só de `computeBasePayable`/`computeSettlementTarget`. `totalDiscount` continua sendo o derivado de `recomputeSaleTotals` (`max(0, revenue − paid)`) para relatórios. Bundle (§19): o chunk com a mensagem do cap contém `totalDiscount` apenas no recompute (contagem em §19).

## 5. F1.2 (DATA-034) — `data-033-fix-hardgate-settlement-target` 6/6

`revenue 50 · cupom 10 · pago 40 · explicit 0 → ALLOW` (era RED "faltam R$ 10,00") · `pago 40 · explicit 10 → DENY` ("desconto informado (R$ 10,00) reduziria o valor devido para R$ 30,00, menos do que o total já pago (R$ 40,00)") · `pago 30 · explicit 10 → ALLOW` · `pago 50 → cap DENY` (restante 40) · sem cupom: `50 · explicit 10 · pago 40 → ALLOW`, `pago 45 · explicit 10 → DENY`, `explicit 5 → ALLOW`.

## 6. `initiateSalePayment`

`revenue 50 · cupom 10 → createAsaasPayment.value = 40` via `computeBasePayable` (teste §5, mock do Asaas). Webhook/`OnlinePayment`/PAY-10: **byte-equivalentes** (`git diff ee312f1 51b2de3 -- payment.service.ts` = 3 linhas: import + expressão do valor).

## 7. Fidelidade preservada

`revenue 50 · cupom 10 · pago 40 → EARN 40`; `revenue 50 · desconto explícito PDV 10 · pago 40 → EARN 50` (teste `§6/§33`; browser: venda com cupom concluída → EARN 40). `loyalty.service` sem diff; o helper de settlement não é política de fidelidade.

## 8. Protocolo e ordem de locks

`lockSaleForUpdate(tx, saleId)` = `SELECT "id" FROM "Sale" WHERE "id" = $1 FOR UPDATE` dentro da `$transaction` → `readPayableState` (releitura: itens, cupom, Σ pagos) → recompute Decimal → validar → escrever. Usuários: `addSalePayment`, `removeSaleItem`, `updateSaleItem`, `assertSaleSettledForCompletion` (→ `completeSaleManually` e F1.1 `setSaleProgress(ENTREGUE)`). Outros writers que reduzem o devido: nenhum (cupom só na criação do pedido público; desconto explícito não persiste; IA/imports/API PDV não tocam itens; `removeSalePayment` reduz o pago, não o devido).

**Ordem de aquisição (auditada, sem inversão):** `OrderRequest` (claim `updateMany`, `setOrderRequestStatus`/`approveOrderRequest`) e `OnlinePayment` (claim, webhook) vêm **antes** de `Sale`; `Sale` (FOR UPDATE nos fluxos manuais; `updateMany` claim em `concludeSaleCore`/`cancelSale`/`setSaleProgress`) vem antes de `SaleItem`/`SalePayment` (insert/update/delete), depois `StockMovement` (create), depois `Customer`/`LoyaltyTransaction`/`Coupon` (`applyEarnForSale`), depois `OutboundNotification`. Nenhum fluxo adquire `OrderRequest` ou `OnlinePayment` **depois** de `Sale` com escrita (`setSaleProgress` em vinculada só lê `orderRequest`); `removeSalePayment` (delete `SalePayment` → update `Sale`) não conflita com `addSalePayment` (lock `Sale` → insert de linha nova, sem lock em linhas existentes). Timeout de transação interativa do Prisma padrão (5 s) — as esperas de lock nos testes de corrida resolvem em milissegundos. **Sem risco concreto de ciclo.**

## 9. Direto / cumulativo / concorrência (`data-034-033-payment-invariants` 17/17)

`50.00/50 → ALLOW`; `50.01`, `50.05`, `53.00 → DENY` (0 linhas) · `30 + 20 → 50 ALLOW`, `+0.01 → DENY` ("já está quitada") · **concorrência exata `50 ∥ 50` ×10:** 1 sucesso, 1 negação, 1 linha, `totalPaid 50` em todas · **split compatível `40 ∥ 60` ×5:** ambas, `totalPaid 100` · `70 ∥ 70` ×5: uma.

## 10. Pagamento × redução de item

`due 100: A = pagar 100 ∥ B = item → 70` (×5): invariante final `totalPaid ≤ basePayable` em todas; exatamente 1 sucesso por rodada (ordem do lock decide).

## 11. Pagamento × desconto explícito

`base 100: A = pagar 100 ∥ B = concluir com desconto 30` (×5): nunca `pago 100 ∧ CONCLUIDA(target 70)`; A vence → B negado; B vence → B falha por "faltam" (pago 0) e A passa.

## 12. Troco (S2)

`due 33 · amount 33 · received 50 → totalPaid 33, troco 17`; `received = amount → ok`; `totalPaid` soma só `amount` (browser PDV: `paid 40 recv 50`, troco 10; `/vendas` dinheiro `27,95 recv 30`).

## 13. Validação server-side (payloads fabricados)

`DINHEIRO + received < amount → DENY`; `CARTAO_CREDITO/CARTAO_DEBITO/PIX/APP_IFOOD + receivedAmount → DENY` ("só se aplica a pagamento em dinheiro"); via `addSalePaymentAction` com `remaining/amountDue/totalPaid/change/settled` fabricados → ignorados pelo schema, cap e troco recomputados (`amount 60` sobre 50 negado; `DINHEIRO 50 recv 60` aceito com `totalPaid 50`; depois `0.01` negado).

## 14. Recon de produção (read-only, 20:47:45Z, `ee312f1` ainda em prod)

| Métrica (basePayable = revenue − cupom) | Valor |
|---|---|
| Sales | **167** (máx. `#197`; última escrita 06/09 17:12; pagamentos 160) |
| overpaid / exact / underpaid | **4** / 129 / 34 · vendas com cupom 0 |
| novos O05+ | **nenhum** (universo = O01–O04, idêntico ao doc 143) |
| ABERTA | 1, sem pagamentos, não sobrepaga |

**Hard gate §19 — overpaid não terminal:**

| Caso | status/progress | vinculada | terminal econômico | terminal operacional | Depende de mutação pós-deploy? |
|---|---|---|---|---|---|
| O01 `#6` | CONCLUIDA / ENTREGUE | não | sim | sim | não |
| O02 `#16` | CONCLUIDA / ENTREGUE | não | sim | sim | não |
| O03 `#127` | CONCLUIDA / NOVO | **sim (OR PRONTA = R2)** | sim | **não** | Resolução = DATA-032-R (administrativa); o caminho `OR → ENTREGUE` continua aceito (`concludeSaleCore` no-op; sem cap/gate) — **provado por teste** (RC §19, perfil O03) |
| O04 `#186` | CONCLUIDA / CONFIRMADO | não | sim | **não** (revisão UX-KDS-02) | Resolução = KDS "Entregue" (`setSaleProgress(ENTREGUE)` em CONCLUIDA só alinha progress; sem cap/gate) — **provado por teste** (RC §19, perfil O04) |

Adjudicação: nenhuma das duas resoluções passa por `addSalePayment`, `updateSaleItem`, `removeSaleItem` ou pelo predicado de quitação (que só roda para `status = ABERTA`); o cap não bloqueia nada que precise acontecer após o deploy. **Não há STOP.**

## 15. DATA-033-R (fingerprints read-only, 20:47:45Z)

| Venda | Sale md5 | SalePayment md5 | SaleItem md5 | n pag / n itens |
|---|---|---|---|---|
| `#6` | `accd85aae790246c758fe399d90a8a9e` | `d721562414a426edaf7b8b15730106be` | `c37dc624586867728b7ba97c86153d45` | 1 / 2 |
| `#16` | `f601a40ba5e9a5d975c6c4811050f19a` | `ad58511cf18af52c56e3610116ad13b6` | `37756df45a9f7460b1adc9411dc8094b` | 1 / 1 |
| `#127` | `cd73544bd71e05970b6ef02e5e3414ab` | `0e329e6a5ac76f4e5a68cc92975babcf` | `0d869addc9fc6a8ad7d1e4858966748f` | 1 / 2 |
| `#186` | `47939512e6fca6f7bedb82c9e6d82774` | `e265ce8990c0b4337a3c63e11095c8cd` | `1a1feb54f1c16cae3a841ad6703dda52` | 1 / 2 |

Legíveis pelo runtime candidato: teste com perfil O01 (CONCLUIDA `48 > 47.95`) → `getSaleById`/`listSales` ok; pagamento novo negado ("não pode ser editada"). **DATA-033-R = OPEN**, universo O01–O04, sem remediação.

## 16. Fronteira PAY-13 / PAY-12 / DATA-030

- **PAY-13** (reproduzido): cobrança `PENDING` 100 → itens editados para 70 → cobrança permanece 100 (teste §25); prod: `online_pending_mismatch = 0` de 3. **OPEN**, não corrigido; não altera o invariante manual.
- **PAY-12**: prod `cancelled_with_payments = 2`, `cancelled_online_received = 0`; `cancelSale` sem diff → **OPEN / zero delta**.
- **DATA-030**: `online_received_without_salepayment = 1`; `computeCashSales`/webhook sem diff → **OPEN / zero delta**.

## 17. Regressões e suítes (branch `ba68aa1`, staging)

| Suíte | Resultado |
|---|---|
| Alvo (DATA-034/033/033a, F1.2/DATA-032, F1.1/F1.0, DATA-001/003/006/007/009/010A/013/018/019, PAY-10, R1, idempotência submissão/SalesEvent, UX-KDS-01/02, R-b, B3.1, /hoje, /pedidos, RBAC) | **31 arquivos / 243 / 0 falhas** |
| `data-034-033-payment-invariants` (após §19) | **17/17** |
| Unit / Components / Security | 14/129 · 8/46 · 22/189 |
| Integração completa (banco limpo) | **53 passed (53) · 390 passed (390) — execução final 2026-09-09T10:58Z, sem waiver** |
| `tsc` / `lint` / `npm audit` | 0 / 0 / 0 |

Caracterização RED→GREEN: os 4 `it.fails` do doc 143 e o hard gate do doc 144 são testes normais verdes; a evidência RED permanece nos docs 143/144 e nos comentários de cabeçalho dos testes.

## 18. Browser RC (staging, dev server do worktree em `ba68aa1`, JWT local, fixtures `d034b-` removidas; aba nova para o PDV, console 0)

- **Desktop `/vendas/[id]` (`#11752`, 47,95):** cartão débito e PIX **sem** campo "Valor recebido"; **sobrepagamento** PIX 48,00 → "O valor informado (R$ 48,00) é maior que o saldo restante de R$ 47,95."; **parcial** PIX 20,00 → aceito; **dinheiro** 27,95 recebido 30,00 → aceito (DB `DINHEIRO 27.95 recv=30.00`), "Venda quitada", "Pago R$ 47,95"; **quitada** PIX 1,00 → "Esta venda já está quitada (valor devido R$ 47,95, pago R$ 47,95). Nenhum pagamento adicional é aceito."
- **Desktop `/vendas/[id]` com cupom (`#11753`, 50 − 10):** "Restante: R$ 40,00"; dinheiro **40,00** (exato = líquido) recebido 50,00 → "Troco: R$ 10,00", aceito, "Venda quitada"; "Concluir venda" → **Concluída**; DB `CONCLUIDA paid=40 coupon=10 discount=10`, **EARN 40**.
- **PDV (`#11754`, aba nova):** desconto explícito 7,95 → "a cobrar R$ 40,00"; Dinheiro recebido 50 → "Troco: R$ 10,00", "Registrar Dinheiro — R$ 40,00" → "Pago: R$ 40,00 · Restante: R$ 0,00 · Dinheiro (recebido R$ 50,00, troco R$ 10,00)"; "Concluir venda" → "Venda concluída — R$ 47,95 · Troco: R$ 10,00"; DB `CONCLUIDA openedInPdv=true paid=40.00 discount=7.95 | DINHEIRO 40.00 recv=50.00`; **console 0 erros**; 0 `alert`.
- **Mobile 375×812 (`/vendas/[id]`):** `scrollWidth = innerWidth = 375`, campo de dinheiro presente, "Venda quitada"; console 0. (Screenshots intermitentes por a janela do app estar em segundo plano; validação pelo DOM hidratado + DB.)

## 19. Artefato (congelado)

| Campo | Valor |
|---|---|
| tag | `casa-roxa-gestao:release-20260908-data033-51b2de3` |
| base / runtime | `ee312f1` / `51b2de3` |
| Image ID | `sha256:da8f2ac7a3a9fa750cc1d3b6c6083271589de057c261c85376a7c77d26dc9c3d` |
| OCI revision / created | `51b2de3` / `2026-09-08T20:53:58Z` |
| `/app/COMMIT` | `commit=51b2de3 lock_sha256=08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275 build_date=2026-09-08T20:53:58Z` |
| Node | `v20.20.2` |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) |
| tar | `F:\tmp\rcx-kds-artifacts\casa-roxa-gestao-release-20260908-data033-51b2de3.tar` · SHA256 `fc01580ff72e480685073e823654497d34eca03c2d1edb55643705155f6990e0` · **414520832** bytes · integridade OK (27 entradas, `.env` no tar 0) |
| migrations no artefato | 57 (última `20260903140000_data057_casa_churrasco_subcategory`) = prod 57 |
| build | Node 20 clean-room, `npm ci`, `npm run build`, `docker build --no-cache`; `BUILD_EXIT=0`; Image ID igual antes/depois do `docker save`; worktree de build detached em `51b2de3`, árvore limpa; 0 mudança de runtime após o build |
| marcadores no bundle | d034_markers: for_update=3 cap_msg=1 quitada_msg=1 cash_only_msg=1 retro_msg=1 target_msg=2 received_field=2 · totalDiscount_in_payable_chunk: 1 (recompute derivado legítimo) · rc0_markers: orchestrator=1 divergent=3 f12_linked_guard=2 pay10=2 kds02_kind=3 |

## 20. EtherHiding

| Marcador | arquivos | não-FAXINEIRO |
|---|---|---|
| `bsc-dataseed` | 0 | 0 |
| `binance\.org` | 0 | 0 |
| `eth_call` | 4 | 0 |
| `ethers\.` | 0 | 0 |
| `web3\.` | 0 | 0 |
| `clearfake|ClearFake|EtherHiding` | 3 | 0 |
| `atob\(\s*unescape` | 0 | 0 |
| `document\.currentScript\.remove` | 0 | 0 |
| `checkUA` | 0 | 0 |
| `navigator\.webdriver.*eval` | 0 | 0 |
| `String\.fromCharCode\(.{0,40}\)\s*\)\s*\)` | 3 | 2 |
| `isBot` | 119 | 117 |
| `0x[a-fA-F0-9]{40}` | 0 | 0 |

fromCharCode fora do FAXINEIRO: `.next/server/app/(app)/importar/page.js
.next/server/app/api/export/pdf/route.js` · amostra isBot: `erable:!0,get:b[c]})}(b,{isBot:function(){return e},use` · scripts externos em HTML: `(nenhum)` · crypto_libs=0. Benignos conhecidos (docs 134/138): `isBot` (detecção de bot do Next/analytics), `String.fromCharCode` em SheetJS/jsPDF, `0x…40` em hashes de chunk; nenhum marcador de EtherHiding/ClearFake (bsc-dataseed, binance.org, eth_call, ethers/web3, atob(unescape, currentScript.remove, checkUA, webdriver+eval) → **malicious = 0**.

## 21. Veredito

Todos os gates do GO verdes: base/manifest exatos; helpers provados; `totalDiscount` fora da autoridade; F1.2, cobrança e fidelidade conforme decisão; lock compartilhado com ordem auditada; cap direto/cumulativo; concorrência ×10; corridas pagamento×item e pagamento×desconto; troco S2; payloads fabricados negados; recon prod sem O05 e sem overpaid nonterminal dependente de mutação; fingerprints O01–O04 registrados (DATA-033-R OPEN); PAY-13/PAY-12/DATA-030 delta 0; regressões e suíte completa limpas; estático 0; browser desktop + mobile sem erros; artefato congelado com identidade; EtherHiding 0 malicioso.

**DATA-034/033/033a = READY FOR DEPLOY REVIEW** (artefato `casa-roxa-gestao:release-20260908-data033-51b2de3`, Image `da8f2ac7a3a9…`). Deploy só com GO explícito (swap sobre `release-20260908-kds02-ee312f1`, 0 migrations, rollback = essa imagem). **PARAR. Não deployar.**
