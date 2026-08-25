# DEPLOY-RUNBOOK — RC release/2026-08-25-hardening

> **Build-once / deploy-same.** Transfere e sobe o artefato imutável já aprovado.
> **NÃO executar sem aprovação final do Bruno.** Nenhum passo reconstrói a imagem.
> **Proibições absolutas neste deploy:** `npm install` no servidor · `docker build` no servidor · alterar `package-lock` no servidor · reativar CI · remover faxineiro/vigia · restaurar `pg_dump` automaticamente no rollback.

## Referências fixas
| Item | Valor |
|---|---|
| Servidor | `root@178.105.191.35` (key `C:\Users\PC\.ssh\infra_2026`) |
| Compose | `/opt/casaroxa/docker-compose.yml` (projeto `casaroxa`, serviço `app`, container `casaroxa-app-1`) |
| Env do app | `/opt/casaroxa/app.env` (não editar valores aqui) |
| Redes | `edge`, `internal` (Postgres só em `internal`) |
| Watchdog (vigia) | cron `*/3 * * * *` → `/opt/casaroxa/watchdog-injection.sh` (MANTER) |
| Faxineiro | `src/instrumentation.ts` embutido na imagem (MANTER) |
| Tarball local | `…/scratchpad/cleanroom/casa-roxa-gestao_release-2026-08-25.tar` (~411 MB) |

---

## 1. Estado atual da produção
- App `casaroxa-app-1` rodando `casa-roxa-gestao:vendas-pgto` (Up ~2 dias).
- Postgres `postgres:16-alpine` na rede `internal`. Disco `/`: 113 GB livres.
- Vigia (cron `*/3`) e faxineiro ativos. Site limpo no último check.
- Deploys atuais são manuais (CI congelado pelo incidente de supply-chain).

## 2. Image ID atual para ROLLBACK
```
casa-roxa-gestao:vendas-pgto
sha256:36312699c61411cde50018ade186f31990f03e11dc51e513b20f556aea6c44f7
(criada 2026-08-23T16:17:31Z)
```
> Este é o alvo de rollback. Registrar/confirmar ANTES de trocar qualquer coisa.

## 3. RC commit
`322e573da287b97e00dab724b16071014732daca` (branch `release/2026-08-25-hardening`).

## 4. RC lock SHA256
`08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275`

## 5. RC Image ID
`sha256:c54efce6c272b6f7389efc9b39d90481258adddce0710a0f10736e614714b632`

## 6. Tarball SHA256
`14d8a18e43ed4efc6098981e6b90ed657acb5e2ea4fc23cbb3a49ad625b05c98`

## 7. Pré-check do banco (read-only — ABORTA se falhar)
No container do Postgres de produção (confirmar nome/creds via `app.env`):
```bash
# invariante do índice DATA-004: no máximo 1 caixa aberta
docker exec <postgres-prod> psql -U <user> -d <db> -tAc \
  "SELECT count(*) FROM \"CashSession\" WHERE status = 'ABERTA';"   # deve ser <= 1
# estado das migrations (confirmar que só a nova está pendente)
docker exec <postgres-prod> psql -U <user> -d <db> -tAc \
  "SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 5;"
```
- `count > 1` → **ABORTAR** (fechar/consolidar caixas antes; o índice recusaria).
- As 10 migrations originais devem constar; a única pendente é `20260825000001_data004_cashsession_one_open`.

## 8. Backup (emergência — NÃO é rollback)
```bash
docker exec <postgres-prod> pg_dump -U <user> -d <db> -Fc \
  > /opt/casaroxa/backups/pre-deploy-2026-08-25.dump
```
> Guardado só para desastre. **Rollback normal NÃO usa este dump** (ver §20).

## 9. Transferência do artefato (build-once)
Do computador local:
```bash
scp -i C:/Users/PC/.ssh/infra_2026 -o ServerAliveInterval=5 \
  ".../scratchpad/cleanroom/casa-roxa-gestao_release-2026-08-25.tar" \
  root@178.105.191.35:/opt/casaroxa/
```

## 10. Verificação do tarball (no servidor — ABORTA se divergir)
```bash
cd /opt/casaroxa
sha256sum casa-roxa-gestao_release-2026-08-25.tar
# DEVE ser: 14d8a18e43ed4efc6098981e6b90ed657acb5e2ea4fc23cbb3a49ad625b05c98
```
- Diferente → **ABORTAR** (transferência corrompida). Não fazer `docker load`.

## 11. docker load (SEM build)
```bash
docker load -i /opt/casaroxa/casa-roxa-gestao_release-2026-08-25.tar
docker tag <ID-carregado> casa-roxa-gestao:release-2026-08-25
```
> `docker load` NÃO reconstrói. Nenhum `npm`/`build` envolvido.

## 12. Verificação Image ID + labels + /app/COMMIT (ABORTA se divergir)
```bash
docker inspect casa-roxa-gestao:release-2026-08-25 --format '{{.Id}}'
#   esperado: sha256:c54efce6c272b6f7389efc9b39d90481258adddce0710a0f10736e614714b632
docker inspect casa-roxa-gestao:release-2026-08-25 --format '{{json .Config.Labels}}'
#   revision=322e573 · br.casaroxa.lock-sha256=08bde82c… · created=2026-08-25T17:22:15Z
docker run --rm --entrypoint sh casa-roxa-gestao:release-2026-08-25 -c 'cat /app/COMMIT'
#   commit=322e573 / lock_sha256=08bde82c… / build_date=2026-08-25T17:22:15Z
```
- Qualquer divergência de commit/lock/label → **ABORTAR** (artefato não é o RC aprovado).
- *(Obs.: a imagem foi buildada com attestations; se o `{{.Id}}` for apresentado via manifest-list, os labels + `/app/COMMIT` + lock-sha são a verificação autoritativa.)*

## 13. Migration (caminho normal = container one-shot com a imagem RC)
Aplicar a migration ANTES da troca, de forma determinística e verificada, usando a **própria imagem RC**:
```bash
# one-shot: NÃO sobe a app, só roda migrate deploy contra o banco de prod
docker run --rm --entrypoint npx \
  --network casaroxa_internal --env-file /opt/casaroxa/app.env \
  casa-roxa-gestao:release-20260825-322e573 prisma migrate deploy
```
Verificar (GATES — ABORTA se falhar):
```bash
# 1) migration registrada
docker exec <postgres-prod> psql -U <user> -d <db> -tAc \
  "SELECT migration_name FROM _prisma_migrations WHERE migration_name='20260825000001_data004_cashsession_one_open';"
# 2) índice existe
docker exec <postgres-prod> psql -U <user> -d <db> -tAc \
  "SELECT indexname FROM pg_indexes WHERE indexname='ux_cashsession_one_open';"
```
- **NÃO executar SQL manual automaticamente.** O `CREATE UNIQUE INDEX` manual fica documentado **apenas para diagnóstico/emergência** e exige **nova decisão** se o `migrate deploy` falhar:
  `CREATE UNIQUE INDEX IF NOT EXISTS "ux_cashsession_one_open" ON "CashSession"((status)) WHERE status='ABERTA';`
- O entrypoint da app roda `migrate deploy` no boot também — como já foi aplicado no one-shot, será **no-op**. Seed é idempotente (upsert).

## 14. Troca de imagem SEM rebuild (tags IMUTÁVEIS)
Antes da troca, criar tags imutáveis (rollback e release) — **não** usar `vendas-pgto` como única referência:
```bash
# preserva a imagem atual com tag imutável de rollback
docker tag casa-roxa-gestao:vendas-pgto casa-roxa-gestao:rollback-20260823-36312699
# tag imutável da release (a partir do ID carregado no §11)
docker tag sha256:c54efce6c272b6f7389efc9b39d90481258adddce0710a0f10736e614714b632 \
  casa-roxa-gestao:release-20260825-322e573
```
Trocar o compose para a tag release explícita:
```bash
cp /opt/casaroxa/docker-compose.yml /opt/casaroxa/docker-compose.yml.bak-20260825
sed -i 's#image: casa-roxa-gestao:vendas-pgto#image: casa-roxa-gestao:release-20260825-322e573#' \
  /opt/casaroxa/docker-compose.yml
docker compose -f /opt/casaroxa/docker-compose.yml up -d app     # recria SÓ o app; sem build (serviço usa image:)
```
> Confirmar que o `docker compose` não reconstrói (serviço `app` usa `image:`, não `build:`).

## 15. Health checks (ABORTA/rollback se falhar)
```bash
docker ps --filter name=casaroxa-app --format '{{.Status}}'          # Up / healthy
docker logs --tail=40 casaroxa-app-1                                  # "✓ Ready" + "[FAXINEIRO] scrubber+rastreador ativo"
docker exec casaroxa-app-1 node -e 'require("http").get("http://127.0.0.1:3000/",r=>{console.log(r.statusCode);process.exit(0)})'
```
- Não alcançar `Ready`/HTTP em ~90s, ou crash-loop → **rollback (§20)**.
- Ausência do log `[FAXINEIRO] … ativo` → **rollback** (faxineiro não carregou).

## 16. Smoke tests (produção — não-destrutivos)
1. `GET /` e `/login` → 200/redirect (Next + next-auth beta.32 ok).
2. Login real do admin → sessão criada (valida next-auth).
3. Abrir uma página autenticada (dashboard/vendas) → renderiza.
4. Export de relatório PDF (`/api/export/pdf?...`) → 200 + PDF válido (valida jspdf 4).
5. (Opcional) upload de 1 imagem de produto de teste → sucesso (valida sharp 0.35); remover o teste depois.
- Qualquer falha nos itens 1–4 → **rollback**.

## 17. Checks do EtherHiding
```bash
# resposta com UA de navegador não deve conter injeção (faxineiro limpa; rastreador loga se disparar)
docker exec casaroxa-app-1 node -e 'const h=require("http");h.get({host:"127.0.0.1",port:3000,path:"/",headers:{"user-agent":"Mozilla/5.0"}},r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>{console.log(/data:text\/javascript|CmFzeW5j/.test(b)?"INJECAO":"limpo")})})'
docker logs --since=10m casaroxa-app-1 2>&1 | grep -iE "FAXINEIRO|RASTREADOR" | tail
crontab -l | grep watchdog-injection    # vigia continua ativo
```
- Faxineiro/vigia **permanecem**. Detecção pontual do injetor (pré-existente) é esperada até a cura por monitoramento — **não** é critério de abort por si só; ausência do faxineiro é.

## 18. Monitoramento (pós-deploy)
- Vigia cron `*/3` segue rodando (alerta WhatsApp em detecção persistente).
- Acompanhar `docker logs -f casaroxa-app-1` por `[RASTREADOR]` nas primeiras horas e nos horários de ativação do vírus.
- Meta de cura: **N dias sem detecção** com deps limpas + proveniência.
- Observar erros 5xx, reinícios do container e latência nas primeiras 24–48h.

## 19. Critérios objetivos de ABORT
Abortar (não trocar imagem) ou fazer rollback imediato se QUALQUER um:
- Tarball sha256 ≠ `14d8a18e…` (§10) → abortar antes do load.
- Image ID/label/COMMIT ≠ RC (§12) → abortar antes da troca.
- Pré-check `count("CashSession" ABERTA) > 1` (§7) → abortar até consolidar.
- `migrate deploy` falha e o fallback manual do índice também falha.
- Container não fica `healthy`/`Ready` em ~90s ou entra em crash-loop.
- Health HTTP ≠ 200/redirect (§15) ou smoke 1–4 falham (§16).
- Log `[FAXINEIRO] … ativo` ausente no boot.

## 20. Rollback (SEM restore automático do banco)
**Preservar logs/evidências ANTES de reverter.** Depois:
```bash
# volta para a tag imutável de rollback
cp /opt/casaroxa/docker-compose.yml.bak-20260825 /opt/casaroxa/docker-compose.yml
# (ou) sed -i 's#image: casa-roxa-gestao:release-20260825-322e573#image: casa-roxa-gestao:rollback-20260823-36312699#' docker-compose.yml
docker compose -f /opt/casaroxa/docker-compose.yml up -d app
docker ps --filter name=casaroxa-app --format '{{.Status}}'
docker inspect casaroxa-app-1 --format '{{.Image}}'   # deve ser sha256:36312699c614…
```
- **NÃO restaurar `pg_dump`** automaticamente — apagaria transações feitas após o deploy. O dump de §8 é só para desastre irreversível, com decisão manual.
- **NÃO** remover o índice automaticamente. `DROP INDEX IF EXISTS "ux_cashsession_one_open";` **apenas** se o índice estiver causando rejeição indevida de abertura de caixa (a imagem antiga convive com o índice sem problema).
- **Se o motivo do rollback for nova detecção EtherHiding:** primeiro preservar HTML cru, stack, logs, `require.cache` e o container (§ protocolo P0), **sem** limpeza adicional que mascare a evidência; só então reverter a app.

---

### Resumo do fluxo (sem rebuild)
`scp tarball → sha256 verifica → docker load → tag → verifica ID/labels/COMMIT → pré-check banco → backup → sed compose → up -d app → migrate deploy (índice) → health → smoke → checks EtherHiding → monitorar`. Rollback = trocar a imagem de volta. Nunca `build`/`npm`/`restore`.
