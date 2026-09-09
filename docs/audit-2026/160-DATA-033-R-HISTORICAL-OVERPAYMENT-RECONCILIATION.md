# 160 — DATA-033-R · Caracterização dos sobrepagamentos históricos (O01–O04) — READ-ONLY

**Data:** 2026-09-09 (18:34–18:37Z) · **Produção:** runtime `a69814d`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING (0 `OnlinePayment` desde `CANARY_ENABLE_AT`) · **Mutações:** 0 (fingerprint `ded8a69a42636200169715fc758405e3` antes = depois; totais Sale 167 / SalePayment 160 / CashSession 8 / CashMovement 14 / Loyalty 51 / OnlinePayment 3 inalterados; `max(updatedAt)` inalterados). Sem PII: vendas por número, cliente só como "vinculado sim/não", operador por papel.

Scripts: `/opt/casaroxa/d033r-recon.sh`, `d033r-recon2.sh` (logs `scratchpad/d033r-recon*.log`, trecho com snapshot de pedido redigido).

## 1. Baseline e recon (§1, §17)

| | |
|---|---|
| overpaid count / excess total | **4 / R$ 3,25** (#6 = 0,05 · #16 = 0,10 · #127 = 3,00 · #186 = 0,10) — idêntico à linha de base DATA-033/034 |
| O05 desde o fix DATA-033 (`51b2de3`, 09/09 11:06Z) | **0** — mas vacuamente: 0 pagamentos e 0 vendas criados desde o fix (último pagamento 06/09 16:56Z); regressão ainda não exercitada em prod |
| `receivedAmount` | 3 linhas com `received > amount` (PDV, troco), 0 com `received < amount`, 0 fora de DINHEIRO |
| `SalePayment` negativos / zero | 0 / 0 · tabelas de refund/estorno/crédito: **nenhuma** · modelo de crédito de cliente: inexistente |

## 2. Recompute (Decimal exato, Postgres)

| Caso | Venda | gross | coupon | explicit (`totalDiscount`) | basePayable | settlementTarget | Σ `amount` = `totalPaid` | `receivedAmount` | troco | **excess** | fees | `totalNet` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| O01 | #6 | 47,95 | 0 | 0 | 47,95 | 47,95 | 48,00 | NULL | — | **0,05** | 0 | 48,00 |
| O02 | #16 | 54,90 | 0 | 0 | 54,90 | 54,90 | 55,00 | NULL | — | **0,10** | 0 | 55,00 |
| O03 | #127 | 106,90 | 0 | 0 | 106,90 | 106,90 | 109,90 | NULL | — | **3,00** | 0 | 109,90 |
| O04 | #186 | 62,90 | 0 | 0 | 62,90 | 62,90 | 63,00 | NULL | — | **0,10** | 0 | 63,00 |

Em todos: Σ itens = gross; 1 único pagamento; `feePercent` 0; `totalNet = totalPaid − fees` (o excesso vai inteiro para `totalNet`). Nenhum `explicitDiscount` persistido (o campo é só parâmetro de quitação; `totalDiscount` = 0 nos 4).

## 3. O01 — Sale #6 (R$ 0,05)

LOJA (balcão, não PDV) · CONCLUIDA/ENTREGUE · criada 01/08 17:24Z, itens 17:27–17:28 (Taxa de Entrega 8,00 + Costela por kg 0,5 × 79,90 = 39,95), pagamento **CARTAO_CREDITO 48,00** às 17:29:02Z, concluída 17:29:15Z · operador ADMIN (criou e concluiu) · sem cliente vinculado · sem notas · sem CashSession (a primeira só existe em 13/08) · sem OnlinePayment/fiscal.

**Hipótese com evidência:** pagamento único digitado **arredondado para o real inteiro acima** (47,95 → 48,00). Não é troco (cartão; `receivedAmount` NULL); não é taxa (fee 0; a taxa vive em `feeAmount`); não é divergência de preço (Σ itens = gross). Não há como saber, pelos dados, se a maquininha capturou 48,00 (cliente pagou a mais de verdade) ou 47,95 (registro impreciso) — **essa é a incerteza que impede reescrita**. Padrão: entre 86 pagamentos com cartão, 47 são valores inteiros contra 57 vendas com centavos, mas só **2** ficaram acima do devido (O01, O02); 19 ficaram abaixo (os "descontos derivados" do doc 143). Classificação: **manual entry / rounding-up (cartão)**.

## 4. O02 — Sale #16 (R$ 0,10)

LOJA (não PDV) · criada 02/08 16:20Z com 1 item (Frango Assado Inteiro 54,90) · pagamento **CARTAO_DEBITO 55,00** só em 04/08 14:18:26Z, concluída 14:18:35Z · ADMIN · sem cliente · sem notas · sem caixa · sem online. Mesma natureza de O01: **rounding-up manual em cartão**, captura real da maquininha desconhecida.

## 5. O03 — Sale #127 (R$ 3,00) — materialmente diferente

- **Encomenda ER-39** (source ADMIN, kind SEMANAL, **DELIVERY**, bairro centro) criada 30/08 13:10:10Z e aprovada 13:10:30Z pelo ADMIN → Sale #127 (source OUTRO) criada no mesmo segundo com os **2 itens espelhados**: Combo Frango 99,90 + **Taxa de Entrega (moto — Jaú) 7,00** = 106,90. `OrderRequestItem` total = 106,90 (= Sale). `depositRequiredCents` NULL, sem OnlinePayment, `notes`/`adminNotes` da encomenda vazios; `Sale.notes` = snapshot padrão do pedido (sem menção a valor, taxa ou ajuste).
- Encomenda → PRONTA às 14:41Z; **pagamento PIX manual 109,90** às 15:43:39Z; concluída 15:43:45Z (ADMIN). Nenhum item criado após a aprovação (0 emendas), nenhum desconto, nenhuma alteração de quantidade.
- **Δ = 3,00 exatos = 10,00 − 7,00.** Histórico do item "Taxa de Entrega": 7,00 em 9 vendas (01/08–30/08), 8,00 em 13 (preço do produto atualizado para 8,00 em 05/09; Settings hoje: "taxa fixa de R$ 8,00"), 8,10 ×1, **10,00 ×1 (#29, 02/08)**, 15,20 ×1 (#137, SITE, 30/08 — mesmo dia). Ou seja, o snapshot 7,00 vinha do preço vigente do produto naquele dia, e valores diferentes de frete foram praticados caso a caso.
- Cliente vinculado: 1 venda posterior (#189, 06/09, 99,90 pago 99,90, sem frete, sem desconto) — **nenhuma compensação**. Loyalty EARN = 106 pontos (base 106,90), sem ADJUST/REVERSAL.

**Evidência persistida:** o valor recebido por PIX foi 109,90 e foi lançado como tal; o pedido valia 106,90. **Não há registro** (nota, item, desconto, ajuste) da causa. Hipóteses compatíveis: (a) taxa de entrega combinada a R$ 10 (delta exato; R$ 10 já praticado em #29) sem atualizar o item; (b) cliente transferiu 109,90 por decisão própria (gorjeta/arredondamento) e o operador lançou o recebido real; (c) erro de digitação no lançamento (o extrato bancário decide entre a/b e c — dado externo, DATA-030). **Classificação: `manual PIX recorded above order total — cause not persisted` (não inferível dos dados locais; a hipótese (a) é a mais provável, mas não comprovada).**

## 6. O04 — Sale #186 (R$ 0,10)

WHATSAPP · criada 06/09 13:16Z (ADMIN) com Frango Assado Inteiro 54,90 + Taxa de Entrega 8,00 = 62,90 · cliente vinculado · **notas do pedido (trechos, sem PII): "ENTREGAR ÀS 11:00 - DINHEIRO - TROCO PARA R$ 10[0,00] - LEVAR R$ 37,10" e "Pagamento: Dinheiro na entrega"** · pagamento **DINHEIRO 63,00** às 16:52:56Z, `receivedAmount` NULL, concluída 16:53:01Z.

**Evidência persistida:** o combinado era tender de R$ 100 com troco de R$ 37,10 (100 − 62,90). O lançamento gravou 63,00 como `amount` (o editor de `/vendas` não tem campo "recebido"), sem `receivedAmount`. A **sessão de caixa** `cmtp8azc7…` (06/09 03:05Z → 17:28Z, FECHADA): `cashSales` armazenado 118,00 = recomputado (30,00 + 25,00 + **63,00**); `expectedCash` 222,00 = 768,00 + 118,00 − 664,00 (sangrias 14 + 50 + 600); **`countedCash` 222,00, `difference` 0,00**. Se o valor de venda tivesse sido 62,90, o esperado seria 221,90 e a contagem física de 222,00 teria dado **+0,10**. Logo o dado de caixa é consistente com **R$ 63,00 tendo ficado fisicamente na gaveta** (troco entregue de 37,00 em vez de 37,10 — sem moeda de 10 centavos, ou o cliente dispensou). **Classificação: `cash tender/change representation` — o excesso é dinheiro real recebido**, não distorção de registro; o que falta é a representação `amount 62,90 / receivedAmount 100,00 / troco 37,10`, que a UI de `/vendas` não oferecia (S2 do doc 143 é server-side desde DATA-033, mas o balcão continua sem campo "recebido").

## 7. Impacto no caixa (§8)

| Caso | Método | Sessão | Entrou em `cashSales`/`expectedCash`? | Corrigir `amount` hoje mudaria a conferência? |
|---|---|---|---|---|
| O01 / O02 | cartão | nenhuma (antes de 13/08) | não | não |
| O03 | PIX | `cmt63c3pu…` (23/08–02/09, fechada, diff 0) | não (só DINHEIRO) | não |
| O04 | DINHEIRO | `cmtp8azc7…` (06/09, fechada, **diff 0**) | **sim, +0,10** | **sim**: recomputo passaria a 221,90 vs contado 222,00 → +0,10 numa sessão fechada com diferença 0 |

## 8. Impacto em DRE / relatórios (§9)

- **Receita (gross `totalRevenue`) e "Faturamento líquido" (revenue − `totalDiscount`)**: **não afetados** (os 4 gross estão certos e Σ itens = gross).
- **`totalNet` (= `totalPaid` − fees)**: inflado em **+3,25** no total (ago +3,15: 0,05 + 0,10 + 3,00; set +0,10). Consumidores: relatórios por período e por origem (coluna "net"), `getRevenueLast30Days().net` (dashboard) e o relatório por forma de pagamento (Σ `SalePayment.amount`/`netAmount`: PIX +3,00, DINHEIRO +0,10, crédito +0,05, débito +0,10).
- Contexto global (vendas CONCLUIDA): Σ revenue 12 264,22 vs Σ paid 12 090,34 — o líquido está **173,88 abaixo** da receita por causa dos sub-pagamentos históricos; os sobrepagamentos são +3,25 dentro disso.
- **Separação:** *financial reporting distortion* = +3,25 nas métricas baseadas em pagamento (net/por método); *payment-record distortion* = 4 linhas `SalePayment.amount > payable` (O01/O02/O03 sem representação da causa; O04 com representação incompleta do tender).

## 9. Fidelidade (§10)

`applyEarnForSale` usa `floor(totalRevenue − couponDiscount) × 1`: #127 → **106** pontos (floor 106,90; não 109), #186 → **62** (não 63); #6/#16 sem cliente → sem EARN. Amostra de controle (#188–#193): pontos = floor(base) em 5/5. **Provado: loyalty independe do sobrepagamento.**

## 10. Cliente, refund, compensação (§11–§12)

- Cliente vinculado: O01 não · O02 não · O03 sim · O04 sim.
- Evidência de crédito/devolução/ajuste posterior/venda compensatória: **nenhuma** — 0 `SalePayment` negativos, 0 tabelas de refund/void/crédito, 0 `CashMovement` cujo motivo cite estas vendas (os 2 motivos com "troco/ajuste" referem-se a compras/acerto de fundo de caixa de 16/08 e 23/08), 0 `LoyaltyTransaction` ADJUST/REVERSAL nos clientes, 0 vendas posteriores com desconto/sub-pagamento igual ao excesso, 0 `AiActionApproval` relacionadas, 0 cancelamentos.

## 11. Opções contábeis (§13–§15) — avaliação, sem implementar

| Caso | A. manter fato | B. corrigir `amount` histórico | C. ajuste compensatório explícito | D. tender/troco | E. anotação administrativa | **Preferência** |
|---|---|---|---|---|---|---|
| O01 (0,05) | seguro | **não**: captura real da maquininha desconhecida; reescrita silenciosa | desproporcional; sem primitiva | n/a (cartão) | sim | **A + E** |
| O02 (0,10) | seguro | idem | idem | n/a | sim | **A + E** |
| O03 (3,00) | seguro | **não**: apagaria o fato de que 109,90 entraram; causa não persistida | **possível no futuro** se o PO confirmar cobrança indevida e devolver (exige primitiva de saída: não existe) | n/a (PIX) | sim (registrar causa quando conhecida) | **A + E agora; C só com testemunho do PO + primitiva de refund (PAY-12/DATA-030)** |
| O04 (0,10) | seguro e **fiel ao caixa** | **não**: quebraria a conferência fechada (+0,10) | não (o dinheiro existe) | **é a natureza real** (tender 100 / troco 37,00 dado) | sim | **A + E (classificar como D)** |

Imutabilidade histórica (§14): nenhuma reescrita silenciosa; materialidade (§15): O01/O02/O04 são centavos, O03 é R$ 3,00 — mas a única razão para não corrigir **não é** a materialidade, é a ausência de evidência da causa e a fidelidade ao caixa.

## 12. Relação com PAY-12 / DATA-030 (§16)

- **PAY-12** (refund/void de pagamento online): O03 é PIX **manual** (fora do Asaas), logo PAY-12 não se aplica diretamente; mas qualquer devolução de O03 esbarra na mesma lacuna — não existe primitiva de saída/estorno (nem `SalePayment` negativo, nem refund). DATA-033-R **não** deve virar implementação prematura de refund.
- **DATA-030** (conciliação de recebimentos externos): o PIX de 109,90 só existe em `SalePayment`; a conferência contra o extrato bancário (que distinguiria "cliente enviou 109,90" de "erro de digitação") é exatamente o objeto de DATA-030. O03 fica como **caso de teste natural** para DATA-030.

## 13. Veredito

**DATA-033-R = CHARACTERIZED / NO SAFE REWRITE.** O01/O02 = rounding-up manual em cartão (captura real desconhecida); O04 = tender/troco em dinheiro com o excesso **fisicamente no caixa** (conferência fechada com diferença 0 prova que 63,00 entraram); O03 = PIX manual lançado 3,00 acima do pedido, delta igual a um frete de R$ 10 vs 7, **causa não persistida**. Nenhuma evidência de refund/compensação. Reescrita histórica: **não recomendada**. Tratamento: manter fatos + anotação administrativa (E) — mecanismo de anotação hoje = `Sale.notes`/`SalePayment.notes` (edição manual; fora deste GO). **Próximo GO recomendado:** "DATA-033-R ADJUDICATION — testemunho do PO sobre #127 (frete R$ 10? transferência espontânea?) + conciliação do PIX de 30/08 com o extrato (DATA-030)"; se o PO confirmar cobrança indevida, decidir devolução manual e registrar como anotação até existir primitiva de estorno (PAY-12/DATA-030). PAY-13a segue DEPLOYED / CANARY PENDING. **PARAR.**
