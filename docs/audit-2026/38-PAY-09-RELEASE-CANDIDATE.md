# PAY-09 — RELEASE CANDIDATE (sanitizado sobre produção AI-03)

**Data:** 2026-08-28 · **Escopo:** RC do PAY-09/09.1/09.2 + toolchain Node 20,
construído sobre o commit EXATO de produção. **Sem deploy** (parar no gate do RC).
**NÃO** contém AI-05 (`WAITING_EXTERNAL_INPUT`) nem marketing.

---

## Base e sanitização

- **Base = produção AI-03 `4ef7790`** — confirmado read-only: OCI
  `image.revision=4ef7790`, `/app/COMMIT commit=4ef7790`, imagem
  `release-20260827-4ef7790`, lock `08bde82c…`. DB `casa_roxa` na migration
  `20260826160000_ai03_wa_webhook_event`, **0** tabelas/migrations ai05/pay09.
- **Branch `release/pay-09`**, commit RC **`19e2f12`**.
- **Conflito registrado:** cherry-pick de fb3b14a/4b517c9/6c5a819 conflitou (PAY-09
  foi desenvolvido sobre schema com AI-05 + commits de reprodução fora do conjunto).
  Conforme regra, aplicado **manualmente** só o equivalente funcional do PAY-09 sobre
  a base de produção (conteúdo final de `0017fb8`; bloco PAY-09 do schema anexado à
  base; **sem** AI-05).

## Gate de diff (`4ef7790..19e2f12`)

Só PAY-09/PAY-09.1/PAY-09.2/toolchain + 5 docs. Verificação explícita de conteúdo
(linhas adicionadas), **ZERO** em código/schema/testes de: AI-05
(`AiBudgetReservation`/`inference.service`/pricing/`runInference`/oracle/`count_tokens`),
marketing (`google-ads`/`AttributionCapture`/`WhatsAppCta`/`analytics-events`),
migrations `ai05`. As únicas menções a "AI-05" são **prosa em docs 33–37** (o
`.dockerignore` exclui `docs/` da imagem).

## Schema / migrations

- Schema: base de produção + **apenas** os 4 objetos PAY-09 (`GuestCapabilityResourceType`,
  `GuestSession`, `GuestCapability`, `GuestBootstrapToken`); `prisma validate` ✓;
  **0** `AiBudgetReservation`/`AiBudgetStatus`.
- **`migrate deploy` (teste real)** de um DB throwaway baselineado ao estado de
  produção (db push do schema `4ef7790` + `migrate resolve --applied` até ai03):
  aplicou **EXATAMENTE** `20260827180000_pay09_guest_capability` e
  `20260827190000_pay09_1_bootstrap_session`. Schema final: `GuestBootstrapToken`,
  `GuestCapability`, `GuestSession` presentes; `AiBudgetReservation` **ausente**;
  **0** migrations ai05.

## Gates

`tsc` 0 · `lint` 0 · **security 132** (PAY-09 = 51: 25+15+11) · integração 10 ·
unit 32 — **zero testes falhando**. (Sem os testes AI-05 ainda não liberados e sem o
skip do oráculo — esperado na branch limpa.)

## Toolchain (OPS/BUILD-01)

`.nvmrc`/`.node-version`=`20`, `engines.node ">=20.0.0 <21.0.0"`,
`prebuild → scripts/check-node.mjs`. Node 24 → prebuild rejeita limpo (exit 1).

## Supply-chain

- **LOCK SHA256 `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275`**
  = IDÊNTICO ao de produção → **0 dependências novas**.
- `npm audit --omit=dev` → **0 vulnerabilidades**.
- SBOM `docs/audit-2026/SBOM-RC-PAY09.json` (cyclonedx, prod deps, 145 comp),
  sha256 `74b67d911756373e688aa22b90b8279c01b9ee01d953103dbcbb4cb0f887cff1`.

## Build clean-room Node 20 (prova E definitiva — OPS/BUILD-01 fechado)

`git archive 19e2f12` (sem `.next`/node_modules do host) → `docker build`
(`node:20-slim`, `--provenance=false --sbom=false`, build-args
GIT_COMMIT/LOCK_SHA/BUILD_DATE): **end-to-end exit 0**, `✓ Compiled successfully`,
`prerendered as static content`, imagem exportada. **0** ocorrências de
`<Html>`/`_document`/prerender-error/EIO. **OPS/BUILD-01 definitivamente fechado para
release** (o SSG de `/404` gera normal em Node 20).

## Artefato

- Imagem `casa-roxa-gestao:release-20260828-19e2f12`
  - **Image ID** `sha256:78fa73192de87fb67f7071931a8718adaac8f96a1870fc4f94e518a2e5dd881b`
  - config `sha256:cc324329a7ac749b383d0c9e5318ca9647411ab124d48f0aa407dce6c1a74a06`
  - **OCI labels**: `revision=19e2f12`, `created=2026-08-28T12:10:33Z`,
    `title=casa-roxa-gestao`, `lock-sha256=08bde82c…`
  - **/app/COMMIT**: `commit=19e2f12`, `lock_sha256=08bde82c…`, `build_date=2026-08-28T12:10:33Z`
  - migrations ai05 na imagem: **0**
- `docker save` → **`casa-roxa-gestao_release-20260828-19e2f12.tar`**, **412383744 bytes**,
  **sha256 `5c8ee42f8933ae9e824a55508a700c5b377152831138a5cb9e7a3e1dad357b1f`**
  (build-once/deploy-same — NÃO rebuildar no Hetzner).

## Smoke isolado

Imagem rodada contra Postgres descartável (entrypoint sobreposto: `db push` +
`next start`, pois o `migrate deploy` do entrypoint falha from-scratch por
OPS/DATA-MIGRATION-01, irrelevante ao deploy incremental): **HTTP 200** em `/login`,
`/cardapio`, `/`; `[FAXINEIRO]` ativo; `✓ Ready in 502ms`; **sem 5xx**.

## Plano de DEPLOY (NÃO executado — aguarda aprovação)

Incremental sobre produção (prod em ai03/4ef7790):
1. backup `pg_dump` pré-deploy.
2. scp do tarball → **sha256 conferir no servidor** (5c8ee42f…) → `docker load` (sem build).
3. conferir Image ID / revision / lock / `/app/COMMIT` = 19e2f12/08bde82c.
4. `migrate deploy` one-shot → aplica **exatamente** as 2 pay09 (provado).
5. envs novas em `app.env` (se desejar customizar): `GUEST_CAPABILITY_TTL_DAYS`,
   `GUEST_BOOTSTRAP_TTL_MINUTES`, `GUEST_CAP_VERIFY_LIMIT/WINDOW`, `GUEST_ALLOWED_ORIGINS`
   (default já cobre casaroxa.com.br). **Todas têm default seguro** — opcionais.
6. troca de imagem (compose) sem build → health (login 200, público 200, FAXINEIRO).
7. **rollback** = tag da imagem atual `release-20260827-4ef7790` (a1f5e4e35543).

**Nota:** o build local usou Docker Desktop após reinício (flakes EIO/500 anteriores
resolvidos com o restart). Rebuild/empacotar sempre em Node 20 clean-room.

---

**Parado no gate do RC. NÃO deployado. AI-05 intocado. Sem marketing.**
Containers throwaway do smoke (`rc-smoke-app2`, `rc-smoke-pg2`, rede `rc-smoke-net2`)
ficaram (teardown `docker rm` é bloqueado no ambiente).
