# 13 — RELEASE CANDIDATE (2026-08-25) — NÃO DEPLOYADO

> Build-once/deploy-same. Este artefato imutável é o único candidato de produção.
> **Nada foi deployado.** Deploy aguarda aprovação explícita do Bruno.

## 1. Branch
`release/2026-08-25-hardening` (a partir de `main` @ 1b012c8).

## 2. Commit final
`322e573da287b97e00dab724b16071014732daca` (`322e573`).

Histórico (commits pequenos, semânticos):
```
322e573 chore(build): carimba proveniência na imagem (commit/lock/OCI) — SUPPLY-03
6f3c112 chore(repro): package-lock.json como binário (LF) p/ sha determinístico
ae6bbf0 docs(audit): findings, incidente supply-chain, clean-room, LOTE 1, staging
adbb540 fix(ia): AI-01 — cancel_sale e register_stock_movement exigem ADMIN
a864ae2 fix(vendas): DATA-001/006/007 — concludeSaleCore idempotente (balcão+online)
6d52b0f fix(encomendas): DATA-003 — aprovação idempotente (claim antes da venda)
f7ce4ac fix(compras): DATA-002 — confirmação idempotente (claim de transição)
df9afbc fix(cupom): DATA-005 — uso único atômico (incremento condicional)
1fa3058 fix(caixa): DATA-004 — no máximo 1 caixa aberto (índice único parcial)
f7fc93e chore(security/deps): bump controlado zera CVEs + lock limpo + fix sharp 0.35
40c91f3 chore(test): ambiente de staging isolado + harness de integração
```

## 3. Lock SHA256 (determinístico: blob = checkout = git archive)
`08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275`

## 4. Image digest final (NOVO — refere-se ao commit 322e573, com LOTE 1 + AI-01)
- Image ID / digest: `sha256:c54efce6c272b6f7389efc9b39d90481258adddce0710a0f10736e614714b632`
- Tag: `casa-roxa-gestao:release-2026-08-25` · 2.15 GB
- ⚠️ O digest anterior (`sha256:5e8d940b…`, `cleanroom-candidate`) era HEAD **sem** LOTE 1 e **não** é candidato de produção.

## 5. Labels OCI + /app/COMMIT
```
org.opencontainers.image.revision = 322e573
org.opencontainers.image.created  = 2026-08-25T17:22:15Z
org.opencontainers.image.title    = casa-roxa-gestao
br.casaroxa.lock-sha256           = 08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275
/app/COMMIT → commit=322e573 / lock_sha256=08bde82c… / build_date=2026-08-25T17:22:15Z
```

## 6–10. Gates de RELEASE (todos exit 0, com deps limpas)
| Gate | Resultado | Exit |
|---|---|---|
| **unit** | 3 arquivos / **32 testes** ✓ | 0 |
| **integração release** | 8 arquivos / **10 testes** ✓ (DATA-001..007 + AI-01) | 0 |
| **tsc --noEmit** | 0 erros | 0 |
| **lint** | 0 warnings/errors | 0 |
| **next build** | compilou (dentro do build da imagem) | 0 |

> Testes vermelhos de findings ainda abertos: **não há** na árvore (AI-01 foi corrigido e entrou verde; AI-02 e demais não têm teste escrito). A suíte de integração é 100% verde e é o gate.

## 11. Análise do artefato `.next`
- Assinaturas **específicas do injetor** (contrato `0xE757…`) = **0** no `.next` da imagem release (confirmado direto na imagem).
- Análise completa na `cleanroom-candidate` (deps idênticas, mesmo faxineiro): todas as assinaturas específicas = 0; matches genéricos (`bnbchain`/`0x6d4ce63c`/`data:text/javascript`) **só** em `instrumentation.js` (rastreador) + cache webpack; `ServerResponse` nos chunks = `fetchServerResponse` nativo do Next.

## 12. Análise de `node_modules`
- Contrato `0xE757…` = **0** no `node_modules` da imagem release.
- `node_modules` determinado pelo lock `08bde82` (idêntico ao da `cleanroom-candidate`, já analisada limpa).
- Fonte do release: assinatura específica **só** em `src/instrumentation.ts` (nosso rastreador); LOTE 1/AI-01 são lógica de negócio limpa.
- *(O grep recursivo dentro do container sobre 2 GB derrubou o Docker por pressão de recurso; a evidência acima combina confirmação direta na imagem + análise da imagem de deps idênticas + fonte.)*

## 13. Migrations
Uma só: `20260825000001_data004_cashsession_one_open` — `CREATE UNIQUE INDEX IF NOT EXISTS "ux_cashsession_one_open" ON "CashSession"((status)) WHERE status='ABERTA'`. Idempotente. Demais correções = só código.
**Pré-condição (rodar read-only ANTES do deploy futuro):**
```sql
SELECT count(*) FROM "CashSession" WHERE status = 'ABERTA';  -- deve retornar <= 1
```

## 14. Imagem anterior para ROLLBACK
- Tag em produção hoje: `casa-roxa-gestao:vendas-pgto`
- Digest: `sha256:36312699c61411cde50018ade186f31990f03e11dc51e513b20f556aea6c44f7`
- Criada: 2026-08-23T16:17:31Z
- **Rollback normal = reapontar o compose para este digest + `up -d`.** pg_dump é backup de emergência, **não** rollback normal (não restaurar banco automaticamente — apagaria transações pós-deploy). `DROP INDEX ux_cashsession_one_open` só se realmente necessário.

## 15. Findings ainda OPEN (fora deste release)
**Corrigidos neste release:** DATA-001..007, AI-01/AI-01b, SUPPLY-03 (proveniência), SUPPLY-04 (13 CVEs via bump), SUPPLY-05 (lock limpo commitado). DATA-015 já mitigado.
**Seguem OPEN:**
- **SUPPLY-01** — injetor EtherHiding (raiz fileless não identificada). Build limpo produzido; cura = dias sem detecção do rastreador. Faxineiro/vigia mantidos.
- **AI-02** (confirmação de ação destrutiva só no LLM), **AI-03/04/05/06/07**.
- **PAY-01** (fail-closed defensivo do webhook, P2), **PAY-02** (rate-limit), **PAY-03/04** (IDOR), **PAY-06/08**.
- **AUTH-01** (rate-limit login), **AUTH-02** (sessão irrevogável 30d), **AUTH-03** (open redirect), **AUTH-05/06/07/08**.
- **INFRA-01** (CRON_TOKEN em query), **SUPPLY-02** (xlsx de CDN).
- **DATA-008..017** (não pertencem ao LOTE 1).

## Artefato para transferência (build-once/deploy-same)
`docker save` → tarball imutável (ver sha256 abaixo). No servidor: `sha256sum` do tarball **antes** de `docker load`, depois `docker inspect --format '{{.Id}}'` deve retornar `sha256:c54efce6c272…`. **NÃO reconstruir no Hetzner.**
- Tarball: `casa-roxa-gestao_release-2026-08-25.tar` (~411 MB) — em `…/scratchpad/cleanroom/`
- **sha256 do tarball:** `14d8a18e43ed4efc6098981e6b90ed657acb5e2ea4fc23cbb3a49ad625b05c98`
- Smoke test da imagem isolada: **HTTP 200**, boot em 790ms, `[FAXINEIRO] scrubber+rastreador ativo`.
