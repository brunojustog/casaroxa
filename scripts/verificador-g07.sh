#!/usr/bin/env bash
# G0.7 — verificador de produção. SOMENTE LEITURA.
#
# Serve três momentos do GO com o MESMO código, de propósito: baseline de saúde (§16),
# prova imediata pós-deploy (§18) e canário de entrada natural (§19/§20). Comparar dois
# relatórios produzidos por comandos diferentes não prova nada; por isso é um script só.
#
# Não envia mensagem, não cria nada, não altera Settings. Toda consulta roda dentro de
# BEGIN TRANSACTION READ ONLY.
#
# Uso:  bash scripts/verificador-g07.sh [rotulo]
set -uo pipefail

ROTULO="${1:-verificacao}"
SSH_KEY="${G07_SSH_KEY:-$HOME/.ssh/infra_2026}"
SSH_HOST="${G07_SSH_HOST:-root@178.105.191.35}"
# Marco do deploy: mensagens depois disto são o canário natural.
DESDE="${G07_DESDE:-2026-09-24 00:00:00}"

remoto() {
  ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o LogLevel=ERROR "$SSH_HOST" "bash -s"
}

echo "=================================================================="
echo " VERIFICADOR G0.7 — $ROTULO"
echo " $(date -u +%Y-%m-%dT%H:%M:%SZ) UTC · somente leitura"
echo "=================================================================="

cat <<SCRIPT | tr -d '\r' | remoto
echo
echo "-- §16/§18 runtime -----------------------------------------------"
docker ps --filter name=casaroxa-app --format "  imagem:   {{.Image}}"
docker ps --filter name=casaroxa-app --format "  status:   {{.Status}}"
echo "  restarts: \$(docker inspect casaroxa-app-1 --format '{{.RestartCount}}')"
echo "  proveniencia:"
docker exec casaroxa-app-1 cat /app/COMMIT 2>/dev/null | sed 's/^/    /' || echo "    <sem COMMIT>"
echo "  segredo OpenAI: \$(docker exec casaroxa-app-1 sh -c 'if [ -n "\$OPENAI_API_KEY" ]; then echo PRESENTE; else echo AUSENTE; fi' 2>/dev/null)"

echo
echo "-- §16 saude HTTP ------------------------------------------------"
for u in https://casaroxa.com.br/ https://casaroxa.com.br/cardapio https://casaroxa.com.br/login; do
  echo "  \$(curl -s -o /dev/null -w '%{http_code} %{time_total}s' --max-time 20 "\$u")  \$u"
done

echo
echo "-- §18 banco -----------------------------------------------------"
docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -v ON_ERROR_STOP=1 -c "
BEGIN TRANSACTION READ ONLY;
select '  migrations=' || count(*)::text from \"_prisma_migrations\" where finished_at is not null;
select '  migrations_pendentes=' || count(*)::text from \"_prisma_migrations\" where finished_at is null;
select '  Settings: enabled=' || \"aiAttendantEnabled\" || ' testPhonesRaw=[' || coalesce(\"aiAttendantTestPhones\",'<NULL>') || ']' from \"Settings\" where id=1;
select '  Settings: mode=' || coalesce(\"aiRolloutMode\",'<NULL>') || ' allow=' || coalesce(\"aiRolloutAllowlist\",'<NULL>') || ' activ=' || coalesce(\"aiActivationAt\"::text,'<NULL>') from \"Settings\" where id=1;
select '  catalogo_visiveis=' || count(*)::text from \"Product\" where active and \"showInMenu\" and \"salePrice\" > 0;
select '  catalogo_fingerprint=' || md5(string_agg(name || ':' || \"salePrice\"::text, '|' order by id)) from \"Product\" where active and \"showInMenu\" and \"salePrice\" > 0;
select '  conversas=' || count(*)::text from \"WaConversation\";
select '  conversas_handedOff=' || count(*)::text from \"WaConversation\" where \"handedOff\";
select '  waMessage_USER=' || count(*)::text from \"WaMessage\" where role='USER';
select '  waMessage_ASSISTANT=' || count(*)::text from \"WaMessage\" where role='ASSISTANT';
select '  aiUsageLog=' || count(*)::text from \"AiUsageLog\";
COMMIT;" | grep -v '^BEGIN\$\|^COMMIT\$'

echo
echo "-- §19 canario de entrada natural (desde $DESDE) ------------------"
docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -v ON_ERROR_STOP=1 -c "
BEGIN TRANSACTION READ ONLY;
select '  eventos_recebidos=' || count(*)::text from \"WaWebhookEvent\" where \"receivedAt\" > '$DESDE';
select '  mensagens_USER=' || count(*)::text from \"WaMessage\" where role='USER' and \"createdAt\" > '$DESDE';
select '  respostas_ASSISTANT=' || count(*)::text from \"WaMessage\" where role='ASSISTANT' and \"createdAt\" > '$DESDE';
select '  uso_de_modelo=' || count(*)::text from \"AiUsageLog\" where \"createdAt\" > '$DESDE';
COMMIT;" | grep -v '^BEGIN\$\|^COMMIT\$'
echo "  ultimos eventos (telefone mascarado):"
docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F" | " -v ON_ERROR_STOP=1 -c "
BEGIN TRANSACTION READ ONLY;
select to_char(\"receivedAt\",'MM-DD HH24:MI:SS'), status, coalesce(\"messageType\",'-'), coalesce(\"ingestDisposition\",'-'), '...' || right(coalesce(phone,'?'),4)
from \"WaWebhookEvent\" where \"receivedAt\" > '$DESDE' order by \"receivedAt\" desc limit 12;
COMMIT;" | grep -v '^BEGIN\$\|^COMMIT\$' | sed 's/^/    /'

echo
echo "-- §22 erros no log (ultimas 400 linhas) -------------------------"
LOG=\$(docker logs casaroxa-app-1 --tail 400 2>&1)
echo "  Server Reference ID (DEPLOY UX / STALE CLIENT): \$(echo "\$LOG" | grep -c 'Server Reference ID')"
echo "  erros de webhook/IA:                           \$(echo "\$LOG" | grep -ci 'erro no atendente\|falha ao gravar observacao\|wa-ingest')"
echo "  OPENAI/ausencia de segredo:                    \$(echo "\$LOG" | grep -ci 'OPENAI_API_KEY\|openai')"
echo "  EtherHiding:                                   \$(echo "\$LOG" | grep -ci 'etherhiding')"
SCRIPT

echo
echo "=================================================================="
