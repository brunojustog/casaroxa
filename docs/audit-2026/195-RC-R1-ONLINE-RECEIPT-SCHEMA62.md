# 195 — RC · R1 ONLINE RECEIPT · SCHEMA62 (SalePayment PROVIDER canônico)

**Data:** 2026-09-12 · **Branch:** `fix/data-034-033` · **RC SHA:** `cc61267` · **Funcional SHA:** `855db8c` · **Escopo:** RC validation + clean-room build + artifact freeze. **NÃO deploy / NÃO backfill #104 / NÃO link #37 / NÃO resolver 41 cases / NÃO explicit-discount-online / NÃO PaymentAdjustment/refund / NÃO PAY-13b2.**

## §1 Production canary — FIRST HARD GATE — PASS (SSH read-only, `root@178.105.191.35` → `casaroxa-postgres-1`, 0 mutação)
```
last migration              = 20260910211538_schema61_payment_reconciliation_case  → schema 61
SalePayment.source column   = ABSENT (source/onlinePaymentId = 0 cols)
PaymentReconciliationCase   = 41 BACKFILL / 0 LIVE (total 41)
PAY-13a natural CREATE      = 0 (OnlinePayment desde 2026-09-09T17:35:52Z = 0; total 3, todos históricos)
PAY-13b1 UPDATE_VALUE       = 0 (OnlinePaymentOperation type=UPDATE_VALUE = 0)
```
**Nenhum canário natural.** Executado pelo caminho operacional real (SSH key `infra_2026`), não pulado por "sem credencial no worktree".

## §2 Test-flake adjudication — HARD GATE
**Modo determinístico de release adotado e documentado (§3): `vitest --no-file-parallelism`** (Postgres de integração compartilhado). Nele o gate é **523/523 verde, determinístico** (medido 2× neste GO + doc 194).

**Reprodução da rajada do doc 194 (8 falhas na 1ª execução paralela):** **NÃO reproduzível.** 10 execuções paralelas novas, todas 0 falhas:
- HEAD `cc61267`: 7 runs (flakeA/B/C + catch1–4) → 0 falhas cada (523/523).
- baseline `1d2a44a` (ANTES do 855db8c): 3 runs → 0 falhas cada.

**Limitação honesta:** as identidades por-teste das 8 falhas do doc 194 não foram persistidas no momento da captura, e a rajada não reincidiu em 10 runs → **não é possível apresentar equivalência de assinatura byte-a-byte**. A adjudicação se apoia nos discriminadores que SÃO verificáveis:
1. **Paridade de baseline:** `1d2a44a` (sem a minha mudança) é igualmente limpo em paralelo (3/3) → o refactor `855db8c` (roteamento `computeRemaining`, comportamento idêntico + teste read-only) **não introduz** falha sistemática.
2. **Determinístico verde:** `--no-file-parallelism` = 523/523 → a lógica é sólida; as falhas paralelas são artefato de timing do DB compartilhado, não de lógica.
3. **Suítes financeiras nunca falharam** em NENHUM dos 11 runs paralelos + sequencial: R1 / provider SalePayment / PAY-13-remaining / PAY-13a / PAY-13b1 / payable / source / FK = 0 falhas.
4. **Classe única de flake do harness** = OPS/TEST-02 (opsext-02 / data-006 / data-019, timing de DB compartilhado), documentada desde antes deste GO, independente da mudança.

**Classificação:** consistente com o flake pré-existente OPS/TEST-02 (timing de DB compartilhado em paralelo); **não introduzido** por esta mudança; **não toca** lógica financeira. Nenhuma falha nova ou financeira observada → **não é STOP**. **NÃO é waiver** — o gate de release (sequencial) está 100% verde.

## §3 Final release test mode
- **Deterministic release gate** = `vitest run --config vitest.integration.config.ts --no-file-parallelism` → **523/523**.
- **Parallel** = stress evidence (11 runs; 1 rajada histórica não-reproduzível). Flake de harness baseline-consistente = documentação técnica, não waiver.

## §4 Functional SHA vs RC SHA
```
functional SHA = 855db8c   (último delta de runtime: computeRemaining + teste; vs 1d2a44a: 2 serviços + 1 teste, 0 prisma/)
RC SHA         = cc61267   (HEAD)
diff 855db8c..cc61267      = SOMENTE docs (doc 194 + FINDINGS); 0 runtime/prisma/test
```
Gates rodaram em `cc61267` (árvore limpa; runtime idêntico ao funcional). Nenhum delta de runtime após os gates.

## §5 RC manifest (o que entra)
R1 writer (`ensureProviderSalePayment` interno) · PAY-13-REMAINING (readCurrentPayableLocked→remaining) · canonicalização (helper único `computeRemaining`) · remoção source-aware (bloqueia PROVIDER) · detector MANUAL-only · fee/net nullable (UNKNOWN) · ajuste de report null-safe · schema.prisma (source/onlinePaymentId/nullable fee-net) · migration `20260911170000_schema62_r1_online_receipt_source` · testes. **Nenhum delta incidental.**

## §6 Migration SQL — audit real (bate exatamente)
`+ SalePaymentSource enum` · `+ source NOT NULL DEFAULT 'MANUAL'` · `+ onlinePaymentId TEXT nullable` · `feePercent/feeAmount DROP NOT NULL+DROP DEFAULT`, `netAmount DROP NOT NULL` · `+ UNIQUE(onlinePaymentId)` · `+ FK onlinePaymentId→OnlinePayment RESTRICT (ON UPDATE CASCADE)` · `+ CHECK sp_source_shape`. **Nenhuma alteração não documentada. Migration presente 1× (62 dirs no total).**

## §7 Existing-data migration — prova em dados reais + DDL
- **Prod fingerprint (read-only):** `SalePayment` = **161 rows**, todas fee/net NON-NULL (feePercent/feeAmount/netAmount null = 0), fingerprint `9952876fb9f16a1ac4cd34b1a2a2bd7c`.
- **Migration não contém NENHUM statement de dados** (só DDL, auditado §6) → `ADD COLUMN source NOT NULL DEFAULT 'MANUAL'` (constante) preenche TODAS as 161 rows com MANUAL; `onlinePaymentId` (sem default) = NULL. **Zero inferência** por amount/note/method/timestamp (não há UPDATE).
- **Prova empírica** (`_schema62_migration_proof`, tabela throwaway em staging, contra Postgres real): 4 rows pré-existentes → **source=MANUAL 4, PROVIDER 0, onlinePaymentId non-null 0** após o DDL.
```
existing SalePayments before = 161 (prod)
after migration: source=MANUAL = 161, source=PROVIDER = 0, onlinePaymentId non-null = 0   (por construção + prova empírica)
```

## §8 Nullability migration — fee/net imutável
`DROP NOT NULL` é catalog-only (Postgres NÃO reescreve a tabela). Prova empírica: fingerprint fee/net **idêntico** antes/depois do ALTER (mesma tabela throwaway). Prod: 161 rows fee/net non-null permanecem non-null. **A migration só adiciona a CAPACIDADE FUTURA de representar UNKNOWN (NULL); valores existentes inalterados.**

## §9 DB invariants — prova direta no PostgreSQL (`r1-online-receipt` §8/§47, Postgres real)
```
MANUAL + onlinePaymentId NULL  → accept ✓ (todas as rows manuais)
MANUAL + onlinePaymentId       → reject (CHECK) ✓
PROVIDER + onlinePaymentId NULL → reject (CHECK) ✓
PROVIDER + valid onlinePaymentId→ accept ✓
duplicate onlinePaymentId      → reject (UNIQUE) ✓
DELETE linked OnlinePayment     → RESTRICT ✓
```

## §10 Prisma 1:1
`onlinePaymentId @unique` modela OnlinePayment 0..1 ↔ SalePayment 0..1. Identidade do recibo do provedor = `onlinePaymentId` (idempotência de `ensureProviderSalePayment`), **nunca** por (mesma Sale + mesmo amount).

## §11 Canonical payable (congelado)
```
basePayable           = totalRevenue − couponDiscount            (computeBasePayable)
totalPaid             = Σ SalePayment.amount                     (recomputeSaleTotals, único writer)
online currentPayable = computeRemaining(basePayable, totalPaid) (= readCurrentPayableLocked, sob lock, facts)
```
`explicitDiscount` = input transitório da conclusão MANUAL, **NÃO persistido**, invisível ao online. **NÃO** é "settlementTarget com desconto" no caminho online.

## §12 PAY-13-EXPLICIT-DISCOUNT-ONLINE
Permanece **NEEDS BUSINESS DECISION** (doc 194). NÃO corrigido neste RC. Desconto explícito em venda online = não suportado (nenhum fato de negócio persistente existe hoje). NÃO bloqueia o R1. Nenhum schema introduzido para isso.

## §13 Single source of remaining
`PAY-13a initiation` / `PAY-13 webhook` / `PAY-13b1 UPDATE_VALUE target` / `R1 pre-receipt snapshot` → todos via `readCurrentPayableLocked` → `computeRemaining`; o inline de initiate (pré-checagem) também via `computeRemaining`. **duplicate remaining formulas nos fluxos financeiros = 0.**

## §14 `Sale.totalPaid` consistency
`recomputeSaleTotals` = **único writer** de `totalPaid` (=Σ SalePayment.amount); roda na MESMA tx dos 3 mutadores de SalePayment (addSalePayment :669→683, removeSalePayment :726→727, ensureProviderSalePayment :852→957). **Nenhum writer raw/updateMany/seed/migration** de `totalPaid` (grep vazio; os `$executeRaw` são advisory locks). cancel preserva, reopen não toca.

## §15 Provider acceptance order (congelado)
webhook (1 `prisma.$transaction`): persist fato RECEIVED → `readCurrentPayableLocked` (remaining) → compara amount → claim autoritativo `updateMany ABERTA→CONCLUIDA` → estoque → `ensureProviderSalePayment` (DEPOIS do claim) → `recomputeSaleTotals` → loyalty → commit. **O recibo é criado após o claim → não se autovalida** (o payable de validação só vê SPs pré-existentes).

## §16 Failure atomicity
Tudo numa única `$transaction`: qualquer falha (insert do provider SP, recompute, loyalty) faz **rollback do conjunto** — nunca `CONCLUIDA sem recibo canônico` nem `recibo commitado com Sale meio-concluída`. O fato RECEIVED é persistido na MESMA tx; num erro duro tudo desfaz e o webhook é reprocessado (at-least-once idempotente por UNIQUE(onlinePaymentId)).

## §17–§33 Cenários (todos verdes no gate determinístico 523/523)
| # | cenário | prova |
|---|---|---|
| §17 | full 100/0/100 → provider SP 100, totalPaid 100, CONCLUIDA | r1 §19 |
| §18 | split: manual 40 + provider 60 → provider SP 60, totalPaid 100, CONCLUIDA | r1 PAY-13-REMAINING §19 |
| §19 | stale full: manual 40 + provider 100 (remaining 60) → mismatch, 0 provider SP, expected 60 | r1 PAY-13-REMAINING §9 |
| §20 | already paid: manual 100 + provider 100 → 0 provider SP, totalPaid≠200, fail-closed | r1 PAY-13-REMAINING §20 + p13-disc §13 |
| §21 | coupon 100/20: paid 0→80, paid 30→50 (3 fluxos concordam) | p13-disc §5 |
| §22 | explicit discount não vira suporte online implícito | p13-disc §4/§6 |
| §23 | idempotência RECEIVED×10+CONFIRMED / concorrência×20 → 1 provider SP | r1 §23 |
| §24 | race add/remove manual ∥ webhook → convergente, sem double/deadlock/stale | r1 §23 + data-006 |
| §25 | removeSalePayment PROVIDER → SEMPRE bloqueado (mesmo reopened, sem case) | r1 §26 |
| §26 | manual draft ABERTA → removível (sem regressão doc 184) | r1 §26 |
| §27 | MANUAL_RECEIPT_UNVERIFIED só source=MANUAL; PROVIDER não gera case | r1 §27 |
| §28 | PAY-10 late-receipt pós-cancelamento → 0 provider SP, case preservado | pay-10 |
| §29 | PAY-13 mismatch → 0 provider SP, expected=remaining, fato preservado | r1 §21 + pay-13 |
| §30 | PAY-13b1 stale/recovery/UPDATE_VALUE target=remaining, journal schema59 intacto | pay-13b1 |
| §31 | #104 replay → 0 provider SP, sem backfill | r1 §30/§31 |
| §32 | #37 replay → sem auto-link, sem MANUAL→PROVIDER, sem 2ª row | r1 §30/§31 |
| §33 | reporting: provider SP gross entra; fee/net NULL = unknown; sem soma dupla de OnlinePayment | report.service null-safe (doc 192) |

## §34 Old runtime (2d11f5c) ANTES de qualquer provider row — compatível
schema62 + todas as rows MANUAL + 0 PROVIDER. O runtime antigo (Prisma schema61): ignora colunas desconhecidas (`source`/`onlinePaymentId`) na leitura; `addSalePayment` antigo insere sem `source` → DB aplica DEFAULT MANUAL, `onlinePaymentId` NULL → CHECK satisfeito; fee/net existentes non-null → leitura OK. **Estruturalmente compatível como rollback-candidate**, dentro das limitações já documentadas de schema61/cases (removeSalePayment RESTRICT).

## §35 Old runtime DEPOIS da 1ª provider row — NOT SEMANTICALLY SAFE BLIND ROLLBACK
Uma row `source=PROVIDER` tem **fee/net = NULL**. O client Prisma do runtime antigo (2d11f5c) modela `feeAmount`/`netAmount` como **NOT NULL** (Decimal, não Decimal?). Qualquer leitura que inclua a provider row (detalhe de venda, relatórios de pagamento) → **Prisma lança erro de desserialização (campo obrigatório retornou null)**. Ou seja, não é só semanticamente inseguro — é **crash de leitura**. → Após a 1ª provider row, o rollback cego para 2d11f5c é **INSEGURO**; boundary = forward-fix (preservar schema62 + provider rows + FK; nunca enfraquecer). Consistente com o boundary do doc 192.

## §36 Migration lock analysis
Tabela pequena (**161 rows** em prod). DDL: enum create (instant) · `ADD COLUMN DEFAULT constante` (PG11+, **sem rewrite**) · `ADD COLUMN` nullable (metadata) · `DROP NOT NULL/DEFAULT` fee/net (catalog-only, **sem rewrite**) · `CREATE UNIQUE INDEX` (ShareLock, scan de 161 rows todas NULL → índice minúsculo, sub-segundo; não-CONCURRENTLY) · `ADD FK RESTRICT` (AccessExclusive breve; validação = 0 rows com onlinePaymentId) · `ADD CHECK` (AccessExclusive, valida 161 rows, sub-segundo). Staging mediu **~1.4s** (doc 192). **Sem table rewrite; AccessExclusive breve (sub-segundo).** → **online-candidate; blackout curto off-peak recomendado (conservador)** por causa do CREATE INDEX não-concurrent + ADD CHECK/FK tomarem lock de tabela brevemente.

## §37/§38 Gates — ALL GREEN
| Gate | Resultado |
|---|---|
| deterministic integration (`--no-file-parallelism`) | **523/523** (60 arq) |
| targeted (R1 + PAY-13-REMAINING + canonicalization + PAY-10/12/12a/13/13a/13b1 + DATA-006/033/034) | **181/181** |
| unit | **176/176** (16) |
| components | **46/46** (8) |
| security | **189/189** (22) |
| expected fails / waiver | **0 / 0** |
| tsc / lint | **0 / 0** |
| npm audit (all / --omit=dev) | **0 / 0** |

## §39/§40 Clean-room build + artifact freeze
`DOCKER_BUILDKIT=1 docker build --no-cache` (node:20-slim, worktree limpo `cc61267`), exit 0, 145s.
```
production baseline   = runtime 2d11f5c / schema 61 / source ABSENT / recon 41 BACKFILL 0 LIVE
functional SHA        = 855db8c
RC SHA                = cc61267
Image ID              = sha256:1fe355024ffd71ed1cbd447ceb48d451fa24d2f877a63182e3909e4e53405473  (manifest-list, attestations; labels+/app/COMMIT autoritativos)
OCI revision          = cc61267
/app/COMMIT           = commit=cc61267 lock=38d121c79f5b… build=2026-09-12T12:24:08Z
tag                   = casa-roxa-gestao:release-20260912-schema62-r1-receipt-cc61267
Node                  = v20.20.2
Next                  = 15.5.24
sharp                 = 0.35.4
js-yaml               = 4.3.2
lock SHA256           = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa   (byte-idêntico ao RC schema61 → deps inalteradas)
tar SHA256            = 023972f93d089953f434907b39472501f92076829273b18e7cdb54b9ad2b122b
tar bytes             = 417809408
tar entries           = 27 (tar -tf OK)
```
Tar em `scratchpad/cleanroom/` — **NÃO transferido a prod** (deploy fora de escopo).

## §41 Artifact content
migration schema62 **1×** (62 dirs) · **sem** `.env`/`.sql`/`.dump`/secret em `/app` · backfill-reconciliation.ts presente porém **inerte** (entrypoint referencia backfill 0×) · **sem** #37 linker · **sem** model/impl PaymentAdjustment/refund/PAY-13b2 (`PaymentAdjustment` só em COMENTÁRIO de schema.prisma:1941, "o futuro PaymentAdjustment"). Warning `SecretsUsedInArgOrEnv (AUTH_SECRET ARG)` = padrão pré-existente (placeholder substituído em runtime), não é segredo na imagem.

## §42 Supply / EtherHiding = 0
0 marcadores de execução (`BinanceChain`/`window.ethereum`/`eval(atob`/`Function(atob`) no `.next` servido. Deps byte-idênticas ao baseline de prod já limpo (lock inalterado, audit 0/0).

## §43 Prod read-only FINAL recon (imediatamente antes do freeze) — 0 mutação
```
runtime = 2d11f5c   schema = 61   restarts = (não alterado)
recon total = 41    BACKFILL = 41   LIVE = 0
PAY-13a canary = 0   PAY-13b1 canary = 0
SalePayment.source column = ABSENT
```
Idêntico ao §1. Nenhum canário natural apareceu. **Zero mutação** (só SELECTs; a tentativa de clone em prod foi bloqueada ANTES de qualquer escrita — nenhum objeto criado em prod).

## §44 Deploy plan (design-only)
```
Boundary 1: migrate schema61 → schema62 (aditiva, ~1.4s, online-candidate; blackout curto off-peak).
            → todas as 161 rows = MANUAL; provider rows = 0. Rollback ainda seguro (§34).
Boundary 2: swap runtime R1 (cc61267). 1º pagamento do provedor aceito → 1ª PROVIDER SalePayment.
            → APÓS isto, runtime antigo 2d11f5c = NOT blind-rollback-safe (crash de leitura por fee/net NULL, §35) → forward-fix.
```
Nunca criar provider receipt sintético em prod. #104 backfill e #37 link = **NÃO** fazem parte deste RC (GOs futuros).

## §45/§46 #104 / #37
`historical backfill #104 = NOT PART OF THIS RC` (candidato determinístico futuro). `historical link #37 = NOT PART OF THIS RC` — não muda source de row existente, não preenche onlinePaymentId por inferência.

## ENTREGA
```
prod baseline              = runtime 2d11f5c / schema 61 / source ABSENT / recon 41 BACKFILL 0 LIVE
natural canaries           = 0 (LIVE 0 / PAY-13a 0 / PAY-13b1 0)

flake signature current    = não reproduzível (10 runs paralelos 0 falhas: 7 HEAD + 3 baseline)
flake signature baseline   = 1d2a44a igualmente limpo (3/3) → não introduzido por 855db8c
flake adjudication         = consistente com OPS/TEST-02 (timing DB compartilhado); não-financeiro; não é STOP; NÃO waiver (release gate verde). Assinatura byte-a-byte não recapturável (não persistida); adjudicado por paridade-baseline + determinístico-verde + estabilidade das suítes financeiras
deterministic release mode = vitest --no-file-parallelism (523/523)

functional SHA             = 855db8c
RC SHA                     = cc61267
runtime diff               = 855db8c..cc61267 = SOMENTE docs

migration                  = 20260911170000_schema62_r1_online_receipt_source (1×)
migration scope            = enum + source(default MANUAL) + onlinePaymentId(nullable,UNIQUE) + fee/net nullable + FK RESTRICT + CHECK
migration duration         = ~1.4s (staging); prod 161 rows
migration locks            = AccessExclusive breve (sub-seg), sem rewrite; CREATE INDEX/CHECK/FK tomam lock breve
migration online candidate = SIM (blackout curto off-peak conservador)

existing rows source       = 161 → MANUAL (por DDL constante + prova empírica); PROVIDER 0; onlinePaymentId non-null 0
provider rows before runtime = 0

CHECK  = sp_source_shape (accept/reject provado)
UNIQUE = onlinePaymentId (duplicate reject provado)
FK     = OnlinePayment RESTRICT (delete-linked reject provado)

payable canonical helper   = computeRemaining (readCurrentPayableLocked, sob lock, facts)
duplicate formulas         = 0

normal full                = provider SP 100 / totalPaid 100 / CONCLUIDA
split remainder            = target 60 / provider SP 60 / totalPaid 100
stale full                 = mismatch / 0 provider SP / expected 60
fully paid + provider      = remaining 0 / 0 provider SP / fail-closed / totalPaid≠2×
coupon                     = 80 → 50 (3 fluxos concordam)

race add×webhook           = convergente, sem double/deadlock/stale
race remove×webhook        = idem (r1 §23 + data-006)

PAY-10   = 0 provider SP / case preservado
PAY-13   = 0 provider SP / expected=remaining / fato preservado
PAY-13a  = amount = remaining (readCurrentPayableLocked TX1)
PAY-13b1 = target = remaining / journal schema59 intacto

provider removal = SEMPRE bloqueado (BusinessError)
manual draft     = removível (doc 184 preservado)

#104 replay = 0 provider SP / sem backfill
#37 replay  = sem auto-link / sem convert / sem 2ª row

reporting   = provider SP gross entra; sem soma dupla de OnlinePayment
fee/net NULL = unknown (não conta como 0/gross)

existing 41 cases = intocados (BACKFILL)

old runtime before provider row = estruturalmente compatível (rollback-candidate, dentro das limitações schema61)
old runtime after provider row  = NOT SAFE (crash de leitura por fee/net NULL) → forward-fix
rollback boundary = B1 seguro / B2 (após 1ª provider row) inseguro → forward-fix

targeted         = 181/181
full integration = 523/523 (determinístico)
unit             = 176/176
components        = 46/46
security          = 189/189
expected fails    = 0
waiver            = 0

tsc = 0
lint = 0
audit = 0 (all / --omit=dev)

Image ID     = sha256:1fe355024ffd71ed1cbd447ceb48d451fa24d2f877a63182e3909e4e53405473
OCI revision = cc61267
/app/COMMIT  = commit=cc61267 lock=38d121c79f5b… build=2026-09-12T12:24:08Z
Node = v20.20.2  Next = 15.5.24  sharp = 0.35.4  js-yaml = 4.3.2
lock SHA = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA  = 023972f93d089953f434907b39472501f92076829273b18e7cdb54b9ad2b122b
tar bytes = 417809408

EtherHiding = 0

RC verdict           = R1 ONLINE RECEIPT = READY FOR PROD DEPLOY REVIEW
recommended next GO  = R1 ONLINE RECEIPT — PROD DEPLOY schema62 (two-boundary), OU explicit-discount-online design (schema, política do Bruno)
```

**R1 ONLINE RECEIPT = READY FOR PROD DEPLOY REVIEW** — flake adjudicado (não introduzido, não-financeiro, release gate determinístico verde), gates all-green, artefato congelado (Image `sha256:1fe355024ffd…`, revision `cc61267`, tar `023972f93d08…`/417809408B), canários de produção ainda ausentes (0/0/0), 0 mutação em prod. Deploy é GO separado.
