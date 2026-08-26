# 18 — RELEASE CANDIDATE LOTE 2 + 2.1 (2026-08-26) — NÃO DEPLOYADO

> Mesmo processo build-once/deploy-same do LOTE 1. **Nada deployado.**

## Recon de produção (read-only) — confirmado
- **Topologia:** Cliente → **Traefik v2.11** (`edge-traefik-1`, único em 80/443) → app. A app **não publica porta no host** (`3000/tcp: null`) — inalcançável exceto via Traefik. `curl` conecta direto em **178.105.191.35** (Hetzner), **sem Cloudflare** (`cf-ray` ausente). **Hops confiáveis = 1** → `TRUSTED_PROXY_HOPS=1` correto.
  > ⚠️ Qualquer mudança de proxy/LB/Cloudflare (adicionar CDN, outro reverse proxy) **exige revisar `TRUSTED_PROXY_HOPS`** — senão o IP derivado passa a ser o do proxy novo, não o do cliente.
- **Rate-limit (código):** OTP chama `checkRateLimit` e retorna **429 ANTES** de `requestOtp` (WhatsApp); pay-card retorna **429 ANTES** de `paySaleWithCreditCard` (Asaas). **429 nunca dispara efeito externo.**

## Itens do RC
1. **Commit final:** `1d196e7a0586c196bad45551bbdf4f7e10199227`
2. **Lock SHA256:** `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (inalterado — sem novas deps npm)
3. **npm audit:** `found 0 vulnerabilities`
4. **SBOM:** 654 pkgs (653 npmjs + 1 sheetjs)
5. **Image ID / digest:** `sha256:ea5b5dc8890dc8dc20823e9fef1e97a36f1131dbb0e02e4aa758fa26c49f34ab`
6. **OCI labels:** revision=`1d196e7` · lock-sha256=`08bde82c…` · created=`2026-08-26T12:39:56Z`
7. **/app/COMMIT:** commit=1d196e7 / lock_sha256=08bde82c… / build_date=2026-08-26T12:39:56Z
8. **Tarball + SHA256:** `casa-roxa-gestao_release-20260826-1d196e7.tar` (~411 MB) — sha256 `2a9db66035621f3e29d82d31714bab86ad04cad5c69928e255a652b59e79c8de`
9. **Gates:** unit **32/32** · integração **10/10** · **security 10 arquivos/29** · tsc **0** · lint **0** · **next build OK** (no build da imagem)
10. **Smoke isolado:** container Up · **HTTP 200** · Next.js **15.5.23** · **[FAXINEIRO] ativo** · Ready 645ms

## Migrations / config do release
- **`20260826000001_add_rate_limit_hit`** — tabela `RateLimitHit` + índices `(scope,key,createdAt)` e **`createdAt`** (usado pelo cleanup). É a **única migração** deste release.
- **`TRUSTED_PROXY_HOPS=1`** no `app.env`.
- **Cron `cleanup-rate-limit`** (retenção 24h, idempotente) — **REQUISITO DE DEPLOY**: sem ele, a `RateLimitHit` cresce indefinidamente → degradação operacional (volume). O cron está **fora** do caminho de login/pagamento; falha nele não os bloqueia.

## Proposta de deploy (a executar só com aprovação)
1. **Pré-check + backup:** `SELECT count(*) FROM "CashSession" WHERE status='ABERTA'` ≤ 1 (invariante do índice já em prod); `pg_dump -Fc` datado.
2. **Build-once:** imagem RC já construída no clean-room; `docker save` → tarball → `scp` → **`sha256sum` confere** → `docker load`. **NÃO rebuildar no Hetzner.**
3. **Verificar** Image ID + labels (revision=1d196e7) + `/app/COMMIT`.
4. **Tags imutáveis:** `docker tag <atual> casa-roxa-gestao:rollback-<data>-<id>`; `docker tag <novo> casa-roxa-gestao:release-20260826-1d196e7`.
5. **Migration one-shot** (imagem RC): `prisma migrate deploy` → aplica só `20260826000001`; verificar tabela + índices.
6. **Config:** adicionar `TRUSTED_PROXY_HOPS=1` ao `app.env`.
7. **Troca de imagem** (sed compose → tag release; backup do compose) + `up -d app` — sem build.
8. **Agendar o cron** no crontab do manager: `0 * * * *` → `curl -H "x-cron-token: $TOKEN" .../api/cron/cleanup-rate-limit`.
9. **Smoke (produção, NÃO destrutivo — brute-force/card-testing já provados em staging):**
   - **login** admin (sessão criada; e uma tentativa errada não trava a conta de outro IP);
   - **webhook** Asaas: POST sem token → 401; (opcional) evento sandbox real → processa 1×;
   - **OTP:** 1 solicitação legítima envia; repetir do mesmo IP além do limite → 429 (poucas chamadas, sem bombing);
   - **pagamento:** 1 pagamento real (balcão + online) → conclui, baixa estoque, fidelidade (revalida DATA-007);
   - **logs:** sem 5xx anormal;
   - **watchdog/rastreador:** `[FAXINEIRO] ativo` no boot; vigia `*/3` ativo; resposta pública sem assinatura EtherHiding.
10. **Monitorar** 24-48h.

## Rollback
- Reapontar o compose para a **tag imutável de rollback** + `up -d app`. **NÃO** restaurar `pg_dump` automaticamente (apagaria transações pós-deploy). A `RateLimitHit`/índice convivem com a imagem antiga sem problema (não precisa dropar). Se necessário reverter a migração: `DROP TABLE "RateLimitHit"` só com decisão manual.

## Findings
- **FIXED (staging):** DATA-001..007 (já em prod), AI-01, PAY-03, PAY-01, AUTH-02, PAY-04 (IDOR autenticado + PII), AUTH-01, PAY-02, + hardening 2.1.
- **OPEN:** **PAY-09** (guest authz por resource id) e os demais dos LOTEs 3+.
