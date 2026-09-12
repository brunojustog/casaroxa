# 196 — DEPLOY · R1 ONLINE RECEIPT · SCHEMA62 · PROD (two-boundary)

**Data:** 2026-09-12 · **Branch:** `fix/data-034-033` · **Artefato:** `cc61267` (RC doc 195) · **Escopo:** deploy em produção (migrate 61→62 + swap runtime). **NÃO rebuild / NÃO backfill #104 / NÃO link #37 / NÃO resolver cases / NÃO provider SP sintético / NÃO explicit-discount-online / NÃO PaymentAdjustment/refund / NÃO PAY-13b2.**

## §1 Natural canary — HARD GATE antes da mutação — PASS (SSH read-only, 0 mutação)
`PaymentReconciliationCase origin=LIVE` = **0** (41 BACKFILL) · PAY-13a natural (OnlinePayment desde 2026-09-09T17:35:52Z) = **0** · PAY-13b1 UPDATE_VALUE = **0**. Nenhum canário natural → prosseguiu.

## §2 Artifact identity — PASS (transfer + verify, sem rebuild)
```
tar transferido  = /opt/casaroxa/casa-roxa-gestao_release-20260912-schema62-cc61267.tar
tar SHA256 (server) = 023972f93d089953f434907b39472501f92076829273b18e7cdb54b9ad2b122b  ✓ (== aprovado)
tar bytes        = 417809408  ✓
docker load      → Image ID = sha256:1fe355024ffd71ed1cbd447ceb48d451fa24d2f877a63182e3909e4e53405473  ✓
labels           = revision=cc61267 · lock-sha256=38d121c79f5b… · created=2026-09-12T12:24:08Z  ✓
/app/COMMIT      = commit=cc61267 lock=38d121c79f5b… build=2026-09-12T12:24:08Z  ✓
```
Nenhum mismatch. Nenhum rebuild.

## §3 Prod baseline (imediatamente antes)
```
runtime = 2d11f5c (release-20260911-schema61-reconciliation-2d11f5c) · schema = 61 · state=running · restarts=0
recon total = 41 · BACKFILL = 41 · LIVE = 0
SalePayment.source / onlinePaymentId = ABSENT · pending migration = schema62 apenas
SalePayment total = 161 · feePercent/feeAmount/netAmount non-null = 161/161/161 · OnlinePayment total = 3
fingerprint (fee/net/amount/method) = b1af98a994dc05d7d0e0da33a92eac1d
```
Bate com o precheck do RC (161 rows, fee/net preservados). Produção não mudou materialmente.

## RISK BOUNDARY 1 — SCHEMA62, ZERO PROVIDER ROWS
### §4 Lock preflight — clean
long_txns=0 · blocked_locks=0 · real DDL (excl. meta-query)=0 · exclusive locks em SalePayment/OnlinePayment=0.

### §5 Migrate 61 → 62
One-off container do artefato (`--network casaroxa_internal --env-file app.env --entrypoint sh … npx prisma migrate deploy`). Aplicada **somente** `20260911170000_schema62_r1_online_receipt_source`.
```
START = 2026-09-12T12:52:09.362Z (09:52:09 BRT) · END = 12:52:11.451Z (09:52:11 BRT) · duração ~2.1s · exit 0
blackout = NENHUM (app 2d11f5c running durante toda a janela)
```

### §6 Post-migration structural validation
schema=**62** · pending=**0** · enum `SalePaymentSource`=1 · `source` DEFAULT 'MANUAL' NOT NULL · `onlinePaymentId` nullable · UNIQUE(onlinePaymentId)=1 · FK `SalePayment_onlinePaymentId_fkey` confdeltype=**r (RESTRICT)** · CHECK `sp_source_shape`=1 · feePercent/feeAmount/netAmount = **nullable**.

### §7 Data preservation
`SalePayment` total=**161** · source=MANUAL=**161** · source=PROVIDER=**0** · onlinePaymentId non-null=**0**. Fingerprint pós = **b1af98a994dc05d7d0e0da33a92eac1d** = **IDÊNTICO** ao baseline (amount/feePercent/feeAmount/netAmount/method inalterados). A migration não reinterpretou o histórico.

### §8 Old runtime window (2d11f5c em schema62)
App 2d11f5c seguiu servindo em schema62: HTTP `casaroxa.com.br/`=200, `/cardapio`=200, `gestao/login`=200, `gestao/`=307. state=running, restarts=0. **Estruturalmente compatível como rollback-candidate** (com as limitações já documentadas schema61/41 cases). **Observação:** 1 `ZodError` (`invalid_string`) em `clientes/page` às 12:52:18Z — página que lê **Customer** (não SalePayment), sem referência a source/onlinePaymentId/R1; erro de validação de dado **pré-existente**, **não relacionado ao schema62** (não recorreu no runtime novo). Fora de escopo deste GO; anotar para revisão futura.

### §9 Pre-swap hard gate — PASS
provider SP=0 · recon LIVE=0 · PAY-13a=0 · PAY-13b1=0.

## RISK BOUNDARY 2 — R1 RUNTIME ACTIVE
### §10 Swap 2d11f5c → cc61267
Backup `docker-compose.yml.bak-preschema62-20260912-125534Z`; `sed` do tag do serviço app (1 linha; tag antiga ausente pós-sed); `docker compose up -d app` → Recreated + Started, exit 0.
```
SWAP_START = 2026-09-12T12:55:34.030Z (09:55:34 BRT) · READY (login=200) ~20s · restarts=0
entrypoint: "No pending migrations to apply" (migrate no-op) · seed boot-critical OK · seed content OK · "Ready in 294ms"
```

### §11 Running artifact identity — PASS
image=`casa-roxa-gestao:release-20260912-schema62-r1-receipt-cc61267` · imageID=`sha256:1fe355024ffd…` · /app/COMMIT commit=**cc61267** · schema=**62** · Node **v20.20.2** · Next **15.5.24** · sharp **0.35.4** · js-yaml **4.3.2** · restarts=0.

### §12 Initial provider-row count
`SalePayment source=PROVIDER` = **0** logo após o swap (nenhum tráfego natural na janela criou provider row). Sem R1 natural canary.

### §13 No synthetic prod R1 test
Nenhuma compra/PIX/webhook/pagamento manual/reopen fabricado. O primeiro provider receipt virá de tráfego real.

### §14 Health smoke — PASS
`casaroxa.com.br/`=200 · `/cardapio`=200 · `gestao/login`=200 · `gestao/`=307. Logs pós-swap: 0 relevantes (0 5xx/Prisma-error/Server-Action/hydration/webhook). ZodError NÃO recorreu no runtime novo.

### §15 Manual-payment regression — observational
Sem pagamento sintético. Rows históricas seguem source=MANUAL; reporting carrega; valores fee/net históricos exibem normalmente (fingerprint inalterado).

### §16 Reconciliation cases
total=**41** · BACKFILL=**41** · LIVE=**0**. Schema62/deploy não alterou os 41 cases.

### §17 #104
Sale histórica segue **sem** PROVIDER SalePayment (provider_sp=0). Nenhum backfill incidental.

### §18 #37
SalePayment histórica segue **MANUAL**, `onlinePaymentId` NULL (opid_notnull=0). Nenhum link automático.

### §19 Reporting
Com 0 provider rows, histórico idêntico: gross/fees/net inalterados (fingerprint = baseline). Campos nullable ≠ mudança de valores existentes.

### §20 PAY-13-EXPLICIT-DISCOUNT-ONLINE
Permanece **NEEDS BUSINESS DECISION**. Não corrigido pelo deploy; não é blocker.

### §21 PAY-13a / PAY-13b1
Monitorados: initiation claims / UPDATE_VALUE = 0 na janela. Qualquer canário natural será reportado separadamente.

### §22 First R1 natural canary — priority
Nenhuma row `source=PROVIDER` surgiu. Protocolo permanece armado: a 1ª provider row = canário natural R1 → coletar read-only (Sale/OnlinePayment/SalePayment ids, source, amount, fee/net NULL, totalPaid pre/post, remaining, status, dup check, recon, stock/loyalty once, webhook) **sem modificar** Sale/SalePayment/reconciliation.

### §27/§28 Rollback boundary
Estado atual = **schema62 + 0 provider rows + runtime cc61267**. Enquanto `source=PROVIDER count = 0`, o runtime antigo 2d11f5c permanece candidato de fallback **estrutural** (lê schema62 pois todas as rows são MANUAL/fee-net non-null). **Após a 1ª provider row:** `2d11f5c = NOT A SEMANTICALLY SAFE BLIND ROLLBACK` (client Prisma antigo modela fee/net NOT NULL → crash de leitura em row PROVIDER com fee/net NULL) → **forward-fix** (preservar schema62 + provider receipt + FK; nunca deletar row / set MANUAL / fabricar fee-net / unlink). schema62 **não** deve ser revertido automaticamente.

### §29 Observation (~10 min)
6 amostras 12:56→13:06Z: app=running/0 restarts em todas; recentErr=0; provider SP=0; recon LIVE=0; PAY-13a=0; PAY-13b1=0. Sem 5xx/Prisma/Server-Action/webhook/outbox/EtherHiding.

### §30 Supply
Running: Next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2. **EtherHiding = 0** (0 marcadores exec em `.next` e no HTML servido).

### §31 Business mutations
Deploy/migration por si = **0 business mutations** (seeds são upserts idempotentes; migration é DDL + default constante). Só tráfego natural de cliente/operador contaria — separado.

## §32 Final classification (sem natural R1 canary)
Deploy saudável, `PROVIDER SalePayment count = 0` →
**R1 ONLINE RECEIPT = PROD DEPLOYED / LIVE RECEIPT CANARY PENDING.** NÃO "fully PROD VALIDATED".

## ENTREGA
```
prod before               = runtime 2d11f5c / schema 61 / source ABSENT / recon 41 BACKFILL 0 LIVE / SalePayment 161 / restarts 0
prod after                = runtime cc61267 / schema 62 / source present / recon 41 BACKFILL 0 LIVE / SalePayment 161 (MANUAL 161, PROVIDER 0) / restarts 0

artifact exact            = casa-roxa-gestao:release-20260912-schema62-r1-receipt-cc61267
Image ID                  = sha256:1fe355024ffd71ed1cbd447ceb48d451fa24d2f877a63182e3909e4e53405473
revision                  = cc61267
tar SHA                   = 023972f93d089953f434907b39472501f92076829273b18e7cdb54b9ad2b122b
tar bytes                 = 417809408

preflight reconciliation LIVE = 0
PAY-13a canary            = 0
PAY-13b1 canary           = 0

schema before             = 61
schema after              = 62
migration                 = 20260911170000_schema62_r1_online_receipt_source (only)
migration duration        = ~2.1s (12:52:09→12:52:11Z), exit 0
lock preflight            = clean (0 long txn / 0 blocked / 0 real DDL / 0 exclusive on targets)
blackout                  = NONE (old app served throughout)

historical SalePayments   = 161
MANUAL after migration    = 161 (PROVIDER 0, onlinePaymentId non-null 0)
PROVIDER before swap      = 0

old runtime/schema62 health = healthy (200/200/200/307; 1 pre-existing unrelated ZodError on /clientes)

runtime after swap        = cc61267 (Image sha256:1fe355024ffd…)
swap→ready                = ~20s
restarts                  = 0

PROVIDER rows after swap   = 0
reconciliation BACKFILL/LIVE = 41 / 0

#104                      = historical Sale still without PROVIDER SP (no backfill)
#37                       = SalePayment still MANUAL, onlinePaymentId NULL (no auto-link)

reporting                 = historical unchanged
fee/net historical        = unchanged (fingerprint b1af98a994dc… pre==post)

5xx                       = 0
Prisma                    = 0 errors
Server Actions            = 0 errors
webhook                   = 0 errors
outbox                    = 0 errors
EtherHiding               = 0

observation               = ~10 min, stable (running/0 restarts, 0 errors, counts flat)

R1 natural canary         = none (LIVE receipt canary PENDING)
PAY-13a natural canary    = 0
PAY-13b1 natural canary   = 0

rollback boundary         = B1 (schema62, 0 provider rows) → 2d11f5c still structural candidate; AFTER 1st provider row → forward-fix (2d11f5c NOT blind-safe: fee/net NULL read crash)

business mutations        = 0 (deploy/migration); natural traffic separate

final verdict             = R1 ONLINE RECEIPT = PROD DEPLOYED / LIVE RECEIPT CANARY PENDING
```

**Próximo:** aguardar o 1º pagamento online real → adjudicar o canário natural R1 (§22/§23), e simultaneamente PAY-13a (§24) / PAY-13b1 (§25) se aplicável. Deploy concluído sem mutação de negócio; rollback = swap de imagem de volta enquanto provider rows = 0 (após a 1ª, forward-fix). #104 backfill e #37 link = GOs futuros.
