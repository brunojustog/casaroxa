#!/usr/bin/env bash
# Canário do deploy de observabilidade de mídia (PROD 2550f27, migrations 70).
#
# SOMENTE LEITURA. Toda consulta roda dentro de BEGIN TRANSACTION READ ONLY.
# Não envia nada, não cria nada, não provoca tráfego.
#
# Valida separadamente, como o GO pede:
#   CANARY-TEXT    primeira mensagem de TEXTO real depois do deploy
#   CANARY-MEDIA   primeira mensagem sem texto (foto, áudio, vídeo, figurinha)
#
# Uso:  bash scripts/canario-midia.sh
#
# Nota: resultado vazio e um resultado — `grep` sai 1 quando nao casa nada, e com
# `set -euo pipefail` isso matava o script exatamente no caso mais comum (canario ainda
# nao chegou). Dai o `|| true` no filtro.
set -euo pipefail

DEPLOY_EM="${DEPLOY_EM:-2026-09-23 20:08:00}"
SSH_KEY="${SHADOW_SSH_KEY:-$HOME/.ssh/infra_2026}"
SSH_HOST="${SHADOW_SSH_HOST:-root@178.105.191.35}"

remoto() {
  ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o LogLevel=ERROR "$SSH_HOST" "bash -s"
}

sql() {
  # Uma transação read-only por chamada. O `-F' | '` mantém a saída legível.
  #
  # O `|| true` no filtro existe porque resultado VAZIO é um resultado legítimo aqui — e
  # `grep` sai 1 quando não casa nada. Com `set -euo pipefail` isso matava o script
  # exatamente no caso mais comum: o canário ainda não chegou.
  printf 'docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F" | " -v ON_ERROR_STOP=1 -c %q\n' \
    "BEGIN TRANSACTION READ ONLY; $1 COMMIT;" | tr -d '\r' | remoto \
    | { grep -v '^BEGIN$\|^COMMIT$' || true; }
}

echo "=================================================================="
echo " CANÁRIO — observabilidade de mídia"
echo " deploy em: $DEPLOY_EM UTC"
echo "=================================================================="

echo
echo "── saúde ──────────────────────────────────────────────────────────"
printf 'docker ps --filter name=casaroxa-app --format "  {{.Image}}"\ndocker ps --filter name=casaroxa-app --format "  {{.Status}} | restarts:$(docker inspect casaroxa-app-1 --format "{{.RestartCount}}")"\n' \
  | tr -d '\r' | remoto

echo
echo "── volume desde o deploy ──────────────────────────────────────────"
sql "select count(*)::text||' eventos' from \"WaWebhookEvent\" where \"receivedAt\" > '$DEPLOY_EM'
     union all select count(*)::text||' com ingestDisposition' from \"WaWebhookEvent\" where \"ingestDisposition\" is not null
     union all select count(*)::text||' WaMessage USER' from \"WaMessage\" where role='USER' and \"createdAt\" > '$DEPLOY_EM';" \
  | sed 's/^/  /'

echo
echo "── CANARY-TEXT — primeira mensagem de texto real ──────────────────"
TEXTO=$(sql "select to_char(\"receivedAt\",'YYYY-MM-DD HH24:MI:SS'), coalesce(\"messageType\",'(null)'),
                    coalesce(\"hasCaption\"::text,'(null)'), coalesce(\"ingestDisposition\",'(null)'),
                    case when \"providerMessageId\" is null then 'id:NULL' else 'id:preenchido' end,
                    status::text
               from \"WaWebhookEvent\"
              where \"receivedAt\" > '$DEPLOY_EM' and \"ingestDisposition\" = 'PROCESSED'
              order by \"receivedAt\" asc limit 1;")
if [ -z "$TEXTO" ]; then
  echo "  PENDENTE — nenhuma mensagem de texto desde o deploy."
else
  echo "  $TEXTO"
  echo "  esperado: messageType=TEXT (ou IMAGE com legenda) · ingestDisposition=PROCESSED · id:preenchido"
  echo
  echo "  WaMessage USER correspondente criada?"
  sql "select count(*)::text||' WaMessage USER no mesmo minuto'
         from \"WaMessage\" m where m.role='USER'
          and m.\"createdAt\" between '$DEPLOY_EM'::timestamp and now();" | sed 's/^/    /'
  echo "  dedup ainda funciona? (nenhum providerMessageId repetido por instância)"
  sql "select coalesce(max(n)::text,'0')||' = maior repeticao de (instance, providerMessageId)'
         from (select count(*) n from \"WaWebhookEvent\"
                where \"providerMessageId\" is not null
                group by instance, \"providerMessageId\") t;" | sed 's/^/    /'
fi

echo
echo "── CANARY-MEDIA — primeira mensagem sem texto ─────────────────────"
MIDIA=$(sql "select to_char(\"receivedAt\",'YYYY-MM-DD HH24:MI:SS'), coalesce(\"messageType\",'(null)'),
                    coalesce(\"hasCaption\"::text,'(null)'), coalesce(\"ingestDisposition\",'(null)'),
                    case when \"providerMessageId\" is null then 'id:NULL' else 'id:PREENCHIDO' end
               from \"WaWebhookEvent\"
              where \"ingestDisposition\" = 'IGNORED_NO_TEXT'
              order by \"receivedAt\" asc limit 1;")
if [ -z "$MIDIA" ]; then
  echo "  PENDENTE — nenhuma mídia sem texto desde o deploy."
else
  echo "  $MIDIA"
  echo "  contrato: ingestDisposition=IGNORED_NO_TEXT · messageType preenchido · id:NULL"
  echo
  echo "  vazou conteúdo de mídia? (deve ser 0 em todas as linhas)"
  sql "select 'com url/mediaKey/base64 em failureMessage: '||count(*)::text
         from \"WaWebhookEvent\"
        where \"failureMessage\" ~* '(https?://|mediaKey|base64|\\\\.enc)';" | sed 's/^/    /'
  sql "select 'eventType com payload suspeito: '||count(*)::text
         from \"WaWebhookEvent\"
        where \"eventType\" ~* '(https?://|mediaKey|base64)';" | sed 's/^/    /'
fi

echo
echo "── distribuição por tipo (só contagem, sem conteúdo) ──────────────"
sql "select coalesce(\"messageType\",'(sem tipo)'), count(*)::text
       from \"WaWebhookEvent\" where \"ingestDisposition\" is not null
      group by 1 order by 2 desc;" | sed 's/^/  /'
sql "select coalesce(\"ingestDisposition\",'(null)'), count(*)::text
       from \"WaWebhookEvent\" where \"ingestDisposition\" is not null
      group by 1 order by 2 desc;" | sed 's/^/  /'

echo
echo "── invariantes que não podem quebrar ──────────────────────────────"
sql "select 'observacoes com providerMessageId NAO nulo (deve ser 0): '||count(*)::text
       from \"WaWebhookEvent\"
      where \"ingestDisposition\"='IGNORED_NO_TEXT' and \"providerMessageId\" is not null;" | sed 's/^/  /'
sql "select 'rollout fail-closed: '||coalesce(\"aiRolloutMode\",'NULL')||' / '||
            coalesce(\"aiRolloutAllowlist\",'NULL')||' / '||coalesce(\"aiActivationAt\"::text,'NULL')
       from \"Settings\" where id=1;" | sed 's/^/  /'

echo
echo "── erros e OpenAI no log ──────────────────────────────────────────"
printf 'echo "  erros: $(docker logs --since 24h casaroxa-app-1 2>&1 | grep -icE "\\berror\\b|exception|falha ao gravar observacao")"\necho "  openai: $(docker logs --since 24h casaroxa-app-1 2>&1 | grep -ci openai)"\n' \
  | tr -d '\r' | remoto

echo
echo "=================================================================="
