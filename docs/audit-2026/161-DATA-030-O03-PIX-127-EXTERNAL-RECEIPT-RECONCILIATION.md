# 161 — DATA-030 / O03 · Sale #127 / ER-39 · Conciliação do recebimento externo (PIX manual) — READ-ONLY

**Data:** 2026-09-09 (18:46–18:49Z) · **Produção:** runtime `a69814d`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING (0 `OnlinePayment` desde 17:35:52Z) · **Mutações:** 0 (Sale 167, SalePayment 160, Loyalty 51, `max(updatedAt)` 06/09 inalterados; nenhuma escrita; scripts removidos do host). Sem PII em docs: cliente só como "vinculado"; nomes que apareceram em fragmentos de mensagem no log local foram redigidos.

Contexto: O01/O02/O04 = ACCEPTED HISTORICAL / NO REWRITE (doc 160). O03 = OPEN / EXTERNAL RECONCILIATION REQUIRED.

## 1. Evidência local (reconfirmada)

| | |
|---|---|
| OrderRequest **ER-39** | source ADMIN (criada pelo ADMIN), kind SEMANAL, **DELIVERY**, `requestedFor` 30/08 14:30Z (11:30 BRT), criada 13:10:10Z, aprovada 13:10:30Z (ADMIN), PRONTA 14:41:25Z; `notes` e `adminNotes` **vazios**; `depositRequiredCents` NULL; itens: Combo Frango @ 99,90 · Taxa de Entrega (moto — Jaú) @ 7,00 → **106,90**; cliente da encomenda = cliente da venda |
| Sale **#127** | source OUTRO, criada 13:10:30Z (mesmo segundo da aprovação; `createdById` nulo = criação pelo fluxo de aprovação), `notes` = snapshot padrão do pedido (204 chars, **sem menção a valor/taxa/frete**), itens espelhados 99,90 + 7,00 = **106,90**, `totalDiscount` 0, `couponDiscount` 0, CONCLUIDA 15:43:45Z pelo ADMIN, progress NOVO |
| SalePayment | **PIX 109,90** às 15:43:39Z, fee 0, `receivedAmount` NULL, `notes` NULL, `id cmtfzbma1…` |
| excess | **3,00** (= 10,00 − 7,00; nenhum item/desconto/ajuste posterior; 0 emendas) |
| Fidelidade | EARN 106 (floor 106,90) → saldo 106 → auto-REDEEM 100 → cupom FIXED **R$ 10** (não usado) → saldo 6, tudo às 15:43:45Z na mesma tx da conclusão; outbox LOYALTY_REDEEM SENT. Base = payable, não o pago |
| Contexto do dia 30/08 | 13 vendas, 12 pagamentos, **3 PIX somando 384,80** (o de 109,90 é o único pagamento com esse valor em toda a base) |

## 2. Busca por evidência de recebimento externo (§2)

| Fonte procurada | Resultado |
|---|---|
| Extrato bancário / OFX / CSV / arquivo de conciliação (projeto, worktrees, `F:\tmp`, host `/opt/casaroxa`, `/root`) | **nenhum arquivo** (só o próprio doc 160 casa com "conciliação") |
| Modelos/tabelas de banco, extrato, anexo, comprovante, importação | **nenhum** (`ImportLog` é de XLSX/NFe; `nfe-parser`, `xlsx-importer` são os únicos importers) |
| Webhook bancário / integração bancária (`app.env`, rotas) | **nenhum** — webhooks existentes: Asaas e WhatsApp |
| Comprovante PIX anexado (uploads) | **nenhum** (uploads = fotos de cardápio `.webp`) |
| Asaas | não envolvido: 0 `OnlinePayment` em 30/08, 0 com valor 106,90/109,90 (PIX foi manual, fora do provedor) |
| Logs do app de 30/08 | não retidos (0 linhas) |
| Mensagens persistidas (`WhatsAppMessageLog`, `OutboundNotification`, `WaConversation/WaMessage`, `ChatMessage`) | ER-39 gerou só os templates "confirmada" (13:10:33Z) e "pronta" (14:42:06Z) — **sem valor**; outbox READY sem valor; **nenhuma conversa do atendente IA** com o cliente; 0 mensagens citando 109,90/106,90; 0 chats internos citando #127 |
| Scripts operacionais no host citando #127/ER-39/109,90 | nenhum (ocorrências de "109.90" são preços de outros produtos em cadastros) |

**EXTERNAL EVIDENCE = NOT AVAILABLE.** Também não existe **nenhuma comunicação persistida de valor ao cliente** (nem 106,90 nem 109,90) — o sistema nunca "disse" um total nesta encomenda.

## 3. Se houvesse extrato (§3) — não aplicável

`amount actually received` = —; `timestamp` = —; `correlation confidence` = —. Alvo de conciliação futuro, preciso: crédito PIX de **109,90 ou 106,90** na conta recebedora em 30/08/2026, janela plausível entre ~09:00 e 12:44 BRT (retirada/entrega 11:30 BRT; lançamento 12:43 BRT); o dia teve 3 PIX manuais (384,80 no total) que também devem casar.

## 4. Classificação (§4–§5)

- `received = 109,90`? **não provável nem refutável** localmente.
- `received = 106,90`? idem.
- **Classificação: UNKNOWN (bank).** `SalePayment accurate to bank` = **UNKNOWN**.
- Mesmo que o extrato mostre 109,90, **não** se conclui que o cliente tem R$ 3,00 a receber: a origem comercial (frete R$ 10? gorjeta/arredondamento espontâneo?) continua não persistida.

## 5. Fronteira do testemunho do PO (§6)

**commercial intent = NOT PERSISTED.** Hipóteses compatíveis com todos os dados locais, em aberto para o PO:

| Hipótese | Compatível com | Se confirmada |
|---|---|---|
| frete combinado a R$ 10 (item ficou com o preço vigente 7,00) | Δ exato 3,00; R$ 10 já praticado em #29; produto reajustado para 8,00 em 05/09 | SalePayment correto; venda sub-registrada em 3,00 no item (registro comercial incompleto) — sem refund |
| cliente transferiu 109,90 por conta própria | operador lançou o recebido real | SalePayment correto; excesso é liberalidade do cliente — sem refund automático |
| erro de digitação (recebeu 106,90) | só o extrato refuta/confirma | SalePayment errado em 3,00 — correção auditável, não silenciosa |

Nenhuma é preenchida sem evidência.

## 6. Refinamento de DATA-030 (§7)

Lacuna caracterizada com um caso real: **`SalePayment.method = PIX` (manual) não tem contraparte verificável** — não há referência de transação, comprovante, importação de extrato nem conciliação; a única "fonte da verdade" do valor recebido é a digitação do operador, e a conferência de caixa (só DINHEIRO) não cobre PIX/cartão. O03 é o caso de teste natural de qualquer futura conciliação (dia 30/08: 3 PIX, 384,80). **Não implementar integração bancária neste GO.** Sugestão de escopo mínimo futuro (não autorizado): campo opcional de referência/comprovante no lançamento PIX manual + importação de extrato CSV/OFX read-only para conciliação — a decidir em GO próprio.

## 7. Veredito

- **O03 verdict = OPEN / UNKNOWN — externally unverifiable with current data; no financial correction.** `refund justified from evidence` = **NÃO**. `historical rewrite justified` = **NÃO**.
- **Recommended next GO:** "DATA-033-R O03 ADJUDICATION — PO testimony + bank statement": (1) PO responde, fora do sistema, o que foi combinado com o cliente em 30/08 (frete R$ 10? transferência espontânea?); (2) PO exporta o extrato da conta recebedora do dia 30/08/2026 (CSV/OFX) e o fornece por arquivo, sem colar dados no chat; (3) conciliação read-only dos 3 PIX do dia; (4) só então decidir entre anotação administrativa (E), correção auditável (C) ou devolução manual registrada. PAY-13a segue DEPLOYED / CANARY PENDING. **PARAR.**
