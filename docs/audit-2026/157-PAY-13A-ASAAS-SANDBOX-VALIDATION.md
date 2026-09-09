# 157 — PAY-13a · Validação no Asaas Sandbox (gate externo final antes do RC schema58)

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `1b0081f`, schema 57 (intocada; 0 chamadas ao provedor de produção) · **Staging:** runtime `9f27bd3`, schema 58 · **Resultado: STOP no §2 — WAITING_EXTERNAL_INPUT (chave de sandbox válida).**

## 1. Hard gate — endpoint

Runtime (`asaas.service.ts`): `SANDBOX_BASE = https://api-sandbox.asaas.com`, `PRODUCTION_BASE = https://api.asaas.com`, seleção exclusivamente por `ASAAS_ENV === "production"`. Todos os arquivos de ambiente de staging/dev usados nesta sonda declaram `ASAAS_ENV=sandbox`; a sonda chama **somente** `https://api-sandbox.asaas.com/v3/…` e recusa qualquer arquivo com `ASAAS_ENV=production` antes de enviar um byte. **API base = sandbox: PASS.** Produção: nunca chamada.

## 2. Validação da credencial (read-only)

Chamada única e somente leitura `GET /v3/customers?limit=1` no host sandbox, com o `ASAAS_API_KEY` lido de cada fonte de ambiente configurada (chave nunca impressa nem gravada):

| Fonte | `ASAAS_ENV` | Chave (mascarada) | Resultado |
|---|---|---|---|
| `F:\tmp\rcx-kds2\.env.staging` (staging isolado) | sandbox | 28 chars, prefixo `STAGI…` (placeholder) | **401 `invalid_access_token`** |
| `F:\tmp\rcx-kds2\.env.local` (dev do worktree) | sandbox | 28 chars, prefixo `STAGI…` (placeholder) | **401 `invalid_access_token`** |
| `F:\Projetos\casa-roxa-gestao\.env.local` (checkout principal) | — | ausente | não aplicável |
| `F:\Projetos\casa-roxa-gestao\.env` (checkout principal) | **production** | chave real de produção | **NÃO usada** (regra: nunca produção) |
| variável de processo `ASAAS_API_KEY` / `docker-compose*.yml` | — | ausente | não aplicável |

Contrato de erro observado (evidência documental para o classificador, doc 156 §4): `HTTP 401 {"errors":[{"code":"invalid_access_token","description":"A chave de API fornecida é inválida"}]}`.

**sandbox authentication = INVALID → STOP.** Nenhuma tentativa com a chave de produção; nenhuma criação de cobrança.

## 3–15. Não executados (bloqueados pelo §2)

Create de fixture, round-trip de `externalReference`, lookup por `externalReference`, GET por id, recuperação de QR Pix, simulação de perda da TX2 com bind tardio real, recovery repetido, zero-lookup, erro de validação real, comparação com o classificador, cleanup do sandbox — **pendentes**. Sonda pronta e revisada: `scratchpad/sandbox-probe.ts` (lê `ASAAS_*` só de `.env.staging`, aborta se o host não for sandbox, imprime apenas ids/status/valores/`code`, nunca a chave; sequência: ping → cliente sintético → create com `externalReference = id sintético` → list por `externalReference` ×3 → GET por id → create inválido (valor 0) para observar o contrato de erro → list da referência inválida). Complementos previstos com a chave: `GET /v3/payments/{id}/pixQrCode` a partir do id recuperado (§7), fixture local CLAIMED/RECONCILE_REQUIRED em staging apontando para a cobrança sandbox real e `initiate` → bind tardio com POST 0 (§8–§9), e `DELETE /v3/payments/{id}` da fixture ao final (§15, apenas sandbox).

## 16. Produção

Chamadas ao Asaas de produção: **0** (chave de produção identificada apenas por nome de arquivo e recusada pela sonda). Mutações no banco de produção: **0**.

## 17. Staging

Nenhuma fixture criada (sonda não passou do §2). Banco de staging consistente (Sale 0, OnlinePayment 0 fora de testes).

## 18. Runtime

Delta de runtime: **0**. Delta de schema: **0**. Nada a ajustar até observar os contratos reais.

## 19. Veredito

**PAY-13a sandbox verdict = NOT VALIDATED — WAITING_EXTERNAL_INPUT: valid Asaas Sandbox API key.** A chave deve ser fornecida apenas pelo mecanismo de environment/secrets do projeto (`.env.staging` do worktree de staging, ou variável de ambiente `ASAAS_API_KEY` com `ASAAS_ENV=sandbox`), nunca em chat/docs/logs. Como obter: painel do Asaas Sandbox (conta sandbox própria, distinta da produção) → Integrações → gerar chave de API. Com a chave presente, reexecutar este GO do §2 em diante; os contratos fail-closed (doc 156) não mudam com o resultado do experimento.

## 20. Reexecução (2026-09-09, após aviso de que a chave teria sido configurada)

Varredura read-only de **todas** as fontes de segredo acessíveis (chave nunca impressa): `.env.staging`/`.env.local` do worktree `rcx-kds2` (mtime 08/09, placeholder `STAG…` 28 chars), `F:	mpcx-ux\.env.staging` (01/09, placeholder), `F:\Projetos\casa-roxa-gestao\.env.staging` (placeholder) e `.env.local` (sem chave), `.env` do checkout principal (**produção**, não usado), variáveis de ambiente Windows nos escopos Process/User/Machine (`ASAAS_API_KEY`, `ASAAS_SANDBOX_API_KEY`, `ASAAS_SANDBOX_KEY`: ausentes), nenhum `.env*` modificado em 09/09, `docker-compose.staging.yml` sem `ASAAS`, e no host de produção `/opt/casaroxa/app.env` (**produção**, 168 chars, não usado), `.env`/`app.docs.env`/`caixa-vigia.env` (sem chave), container em execução `ASAAS_ENV=production`. Ping read-only com a chave de `.env.staging` em `api-sandbox.asaas.com` → **401 `invalid_access_token`** de novo.

**Conclusão: nenhuma chave de sandbox válida está presente em qualquer mecanismo de ambiente/secrets ao alcance desta sessão — STOP mantido (WAITING_EXTERNAL_INPUT).** Local esperado: `F:	mpcx-kds2\.env.staging` (linha `ASAAS_API_KEY=<chave sandbox>`, mantendo `ASAAS_ENV="sandbox"`), ou variável de ambiente `ASAAS_API_KEY` no escopo User do Windows. Produção: 0 chamadas, 0 mutações. Runtime/schema delta 0.
