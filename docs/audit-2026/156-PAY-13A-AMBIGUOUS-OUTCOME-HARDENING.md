# 156 — PAY-13a · Hardening fail-closed: ambiguidade externa + segurança da recuperação

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `1b0081f`, schema 57 (intocada) · **Staging:** schema 58 · **Base:** doc 155 (`2b3b4a1`) preservado como evidência da primeira implementação · **Sem migration nova, sem mudança de modelo (1:1 mantido), sem deploy.**

## 1. Motivo (bloqueio do RC)

| | Semântica do doc 155 | Problema |
|---|---|---|
| R1 | `GET ?externalReference=<id>` = 0 após 5 min (`ABSENT_CONFIRM_MS`) → `FAILED_BEFORE_CREATE` → novo POST | um GET vazio não prova inexistência (latência/consistência do provedor; request despachado sem resposta) |
| R2 | qualquer 4xx **com corpo JSON** (400/401/403/404/405/409/422/429) → `DEFINITE` → novo POST | 4xx genérico não prova que nada foi criado (429 pode ser aplicado após processamento; 403/409/422 sem contrato) |

## 2. Novo contrato — recovery 0

```
RECONCILE_REQUIRED (ou CLAIMED antiga):
  lookup 1 (não removida) → bind tardio → ACTIVE           (providerCalls 0)
  lookup >1               → RECONCILE_REQUIRED + exceção   (STOP administrativo)
  lookup 0                → RECONCILE_REQUIRED permanece/entra; POST = DENY, para sempre
```
`ABSENT_CONFIRM_MS` **removido**. `CLAIM_IN_FLIGHT_GRACE_MS` (45 s) continua apenas como o momento de **iniciar** a consulta de reconciliação — nunca como autorização de criação. Uma claim `CLAIMED` que passa da janela e obtém 0 no GET **transiciona para `RECONCILE_REQUIRED`** (exceção administrativa 1×, `initiationError = "RECOVERY: 0 cobranças … inexistência NÃO provada; POST bloqueado"`); consultas seguintes só atualizam a nota, sem novo push. Um match futuro (1) continua fazendo bind tardio.

## 3. Novo contrato — retry

Novo POST **somente** com prova positiva de que o create anterior não ocorreu: `FAILED_BEFORE_CREATE`, que só nasce de `DEFINITE_NO_CREATE` (§4). Nunca por `timeout + GET 0`, `reset + GET 0`, `5xx + GET 0`, nem por `asaasPaymentId IS NULL`, nem por idade. Decisão administrativa/reconciliação com prova de inexistência: prevista (doc 154), não implementada aqui.

## 4. Classificador fail-closed (`classifyAsaasHttpFailure`, `asaas.service.ts`)

Allow-list de `DEFINITE_NO_CREATE`:
- nenhum request enviado (config ausente) — `code: not_configured`;
- **HTTP 400 com o contrato de erro estruturado do Asaas** `{"errors":[{"code","description"}]}` (rejeição de validação síncrona, ex.: `invalid_*`);
- **HTTP 401 com `errors[]`** (`invalid_access_token`): autenticação rejeitada antes de qualquer processamento — formato **observado ao vivo** no sandbox em 2026-09-09: `{"errors":[{"code":"invalid_access_token","description":"A chave de API fornecida é inválida"}]}` (mesma resposta em `api-sandbox.asaas.com` e no host legado).

Tudo o mais é `AMBIGUOUS`: 400 **sem** `errors[]` estruturado (corpo nulo/HTML/`message`/array de strings), **403, 404, 409, 422, 429** (sem garantia documentada de "não criado"; páginas oficiais de status/erros consultadas devolvem 404 ou só listam 401/403/404/500 sem contrato de criação), **5xx**, códigos futuros/desconhecidos (418, 299, 0…), JSON inválido, timeout/abort, rede/DNS/reset. `createAsaasPayment` devolve `{kind, status, code}`; `initiationError` registra `DEFINITE_NO_CREATE 400 invalid_value: …` ou `AMBIGUOUS 429 -: …`.

| Resposta | Classe | Estado local | POST futuro |
|---|---|---|---|
| 400 + `errors[]` | DEFINITE_NO_CREATE | FAILED_BEFORE_CREATE | permitido (re-claim, mesma linha/referência) |
| 401 + `errors[]` | DEFINITE_NO_CREATE | FAILED_BEFORE_CREATE | permitido |
| 400 sem `errors[]` · 403 · 404 · 409 · 422 · 429 | AMBIGUOUS | RECONCILE_REQUIRED | negado |
| 5xx · timeout · reset · JSON inválido · desconhecido | AMBIGUOUS | RECONCILE_REQUIRED | negado |

## 5. Sucesso / TX2

Inalterados: POST 2xx → TX2 → ACTIVE. POST 2xx + TX2 falha/crash → linha `CLAIMED` durável sem `providerBoundAt` → após 45 s: recovery (1 → bind; 0 → RECONCILE_REQUIRED; >1 → exceção); **POST = DENY** em todos os casos.

## 6. Kill switch (server-side)

Auditoria: `Settings.asaasEnabled` já existia como "master switch" mas era aplicado **só na UI** (checkout/configurações); nenhum gate server-side. Implementado (pequeno e isolado): `assertInitiationEnabled(settings)` antes de qualquer criação de cobrança nas 3 iniciações (venda, rifa, sinal de encomenda) — `asaasEnabled=false` ⇒ `InitiationDisabledError` (`INITIATION_DISABLED`, 409, "Pagamento online temporariamente indisponível…"); **linha de Settings ausente ⇒ negado (fail-closed)**. Continuam ativos: reuso de cobrança ACTIVE (leitura), recovery/bind tardio (GET), status público, webhook, conclusão por webhook. Operação: toggle em `/configuracoes` ("Pagamento online (Asaas)"), sem deploy. Nota: o mesmo flag oculta as opções no checkout (comportamento anterior) — compatível com "disable new initiation".

## 7. Runbook — rollback pós-claim

- **Antes da primeira linha com `asaasPaymentId NULL`** (CLAIMED/FAILED_BEFORE_CREATE/RECONCILE_REQUIRED): rollback de schema possível (`schema58-rollback.sql`, inverso exato, guarda) + imagem `1b0081f`.
- **Depois da primeira claim**: `1b0081f` **não é fallback seguro** (não entende linhas sem id: `findUnique({saleId})` devolve a claim e a iniciação/cartão usariam id nulo). Recuperação: (1) `asaasEnabled=false` (para novas iniciações; webhook/reconciliação vivos) → (2) preservar runtime/schema 58 → (3) reconciliar claims (bind tardio por `externalReference`; decisão administrativa com prova de inexistência) até todas as linhas terem `asaasPaymentId` ou serem removidas com evidência → (4) forward-fix. Não chamar isso de "rollback de imagem".

## 8. Sandbox — entrada externa pendente

`ASAAS_API_KEY` presente em `.env.local`/`.env.staging` é um placeholder (prefixo `STAG…`, 27 caracteres) e é rejeitada com 401 tanto em `https://api-sandbox.asaas.com/v3` (host usado pelo runtime, `SANDBOX_BASE`) quanto no host legado. **WAITING_EXTERNAL_INPUT: valid Asaas Sandbox API key** — a chave deve entrar exclusivamente pelo mecanismo de environment/secrets do projeto (`.env.staging`/`app.env`), nunca em docs/logs/chat. Com a chave: rodar `sandbox-probe.ts` (create com `externalReference` = id local → list por `externalReference` → GET por id → erro de validação conhecido) e limpar fixtures do sandbox. **Mesmo que o sandbox mostre GET 0 após N min, o retry automático não volta** (§2).

## 9. Testes (RED→GREEN)

- Unit `asaas.service.test.ts` — matriz do classificador: 400+`errors[]` → DEFINITE_NO_CREATE; 401+`errors[]` → DEFINITE_NO_CREATE; 400 sem `errors[]` (null/`message`/`errors:[]`/strings) → AMBIGUOUS; 403/404/409/422/429 → AMBIGUOUS; 500/502/503/504/418/299/0 → AMBIGUOUS.
- Integração `pay-13a-initiation-claim` — concorrente ×20 (2 chamadas) e ×10 (3 chamadas): claims 1, POST 1; recusa definitiva (400 + `errors[]`) → FAILED_BEFORE_CREATE → retry na mesma linha; timeout / reset / 5xx / 429 / 403 / 409 / 422 / corpo desconhecido → RECONCILE_REQUIRED, POST 1; sucesso+TX2 falha (estado equivalente) → bind sem POST; recovery 1 → bind; recovery >1 → exceção; **recovery 0 permanece bloqueado: initiate repetido ×5 com claim envelhecida 1 h…5 h → `providerCalls = 1`, GET 5**; CLAIMED antiga + GET 0 → RECONCILE_REQUIRED (push 1×), 24 h depois ainda bloqueado (POST 0), 1 match futuro faz bind; kill switch; contratos PAY-13 em ACTIVE; webhook matched/CLAIMED; backfill-equivalente.
- Regressões: PAY-10, PAY-13, DATA-006, DATA-013 guard, DATA-033/034, PAY-01/PAY-03 (security) — verdes.

## 10. Gates

| Gate (árvore `543eaa3` + ajuste do teste RC; staging schema 58) | Resultado |
|---|---|
| Targeted (33 arquivos: PAY-13a, PAY-13, PAY-10, DATA-006/007/013/018/019/033/033a/034, F1.0/1.1/1.2 (DATA-031/032), DATA-001/003/009/010a, R1, submissão/SalesEvent, UX-KDS-01/02, OPORD, B3.1, /hoje, /pedidos, RBAC) | **290 passed · 0 falhas · 0 expected fail** (15:28:46Z) |
| Unit (inclui matriz do classificador +5) | 14 arquivos · **137 passed** |
| Components / Security (PAY-01, PAY-03 incluídos) | 46 passed / 189 passed |
| tsc / lint / audit | 0 / 0 / 0 (`--omit=dev` 0) · next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 |
| Full integration — execução final | **55 arquivos · 435 passed · 0 falhas · 0 waiver · 0 expected fail** (15:36:13Z–15:37:52Z) |
| Execuções anteriores da suíte completa (mesma árvore runtime) | 15:30Z: 434/435 — `uxmsg-r1-characterization` timeout de transação interativa (5 474 ms > 5 000 ms; contenção ambiental, não paga­mentos); 15:33Z: 434/435 — `rc-submission-idempotency` "mixed cart future" (`sale.count()` global = 6; **TEST-FLAKE-01 reapareceu**) → tratado separadamente: asserção passa a contar só vendas criadas a partir de `t0` (preserva "zero split") + diagnóstico de vendas alheias; execução final limpa |

## 11. Fronteiras

Modelo 1:1 mantido (`saleId`/`orderRequestId` UNIQUE, `asaasPaymentId` nullable `@unique`, CHECK ACTIVE ⇒ id) — sem migration nova. PAY-10/PAY-13/DATA-006 inalterados semanticamente. PAY-13b OPEN / DESIGNED (PUT in-place + política de QR; DELETE/replacement futuro). Backfill das 3 linhas: ACTIVE, ids e fatos financeiros intactos (doc 155 §3). Segurança: next 15.5.24, sharp 0.35.4, js-yaml 4.3.2, audit 0/0.

## 12. Veredito

**PAY-13a = FIXED IN STAGING / FAIL-CLOSED** (nenhum desfecho ambíguo libera POST automaticamente; recovery 0 nunca cria). **schema58 = validado em staging** (sem alteração neste GO). **RC recomendado = SIM, condicionado**: blocker restante = validação em sandbox (chave válida — entrada externa) antes do deploy; o build do RC pode ser preparado em GO próprio.
