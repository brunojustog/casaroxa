# ROTATION-SECRETS — plano pós-incidente (NÃO executar automaticamente)

> **Por quê:** o host serviu malware (EtherHiding). Regra de higiene pós-incidente:
> **assuma que qualquer segredo legível pelo processo da app pode ter vazado** e rotacione todos.
> **Este é um PLANO.** As trocas são feitas **por você (Bruno)** no painel de cada provedor +
> no `app.env`. Eu **não** rotaciono nem exibo credenciais. **Nenhum valor aparece aqui.**

## Pré-requisitos (ordem macro)
1. **Primeiro** subir a imagem limpa (RC) e confirmar boot + faxineiro (ver `DEPLOY-RUNBOOK.md`).
   Rotacionar antes de curar não adianta se o injetor persistir.
2. Rotacionar **depois** de deploy estável — de preferência em janela de baixo movimento.
3. Cada troca segue o mesmo ciclo:
   **gerar novo no provedor → atualizar `/opt/casaroxa/app.env` → `docker compose up -d app` (recarrega env) → verificar → invalidar o antigo no provedor.**
4. Segredos com **dois lados** (webhook, banco, cron) exigem atualizar os **dois** antes de invalidar o antigo.

## Ordem recomendada (externo/alto-valor → interno)
Asaas → WhatsApp/WuzAPI → Anthropic → ASAAS_WEBHOOK_TOKEN → CRON_TOKEN → credencial do banco → AUTH_SECRET (por último; desloga todos).

---

### 1. Asaas (chave de API de pagamento)
- **Uso:** criar cobranças/consultar pagamentos (`payment.service`, `asaas.service`).
- **Risco:** movimentação financeira em nome da loja.
- **Passos:** gerar nova API key no painel Asaas → substituir `ASAAS_API_KEY` no `app.env` → `up -d app` → **revogar a antiga** no Asaas.
- **Verificar:** criar 1 cobrança de teste (sandbox se possível) e consultar status.
- **Blast radius:** falha só em novas cobranças até o restart; cobranças existentes seguem.

### 2. WhatsApp / WuzAPI (token/instância do gateway)
- **Uso:** enviar/receber WhatsApp (atendente IA, notificações).
- **Risco:** envio de mensagens em nome da loja; leitura de conversas.
- **Passos:** rotacionar o token/instância no WuzAPI → atualizar a(s) var(s) correspondente(s) no `app.env` → `up -d app` → invalidar o antigo.
- **Verificar:** enviar 1 mensagem de teste para um número próprio; confirmar recebimento do webhook.
- **Blast radius:** notificações e atendente ficam mudos até o restart.

### 3. Anthropic (API key do chat IA)
- **Uso:** chat interno + atendente (`@anthropic-ai/sdk`).
- **Risco:** custo/uso indevido da conta.
- **Passos:** criar nova key em console.anthropic.com → substituir `ANTHROPIC_API_KEY` no `app.env` → `up -d app` → **revogar a antiga**. Reforçar **limite de gasto** na conta.
- **Verificar:** 1 mensagem no chat `/assistente` responde.
- **Blast radius:** IA indisponível até o restart.

### 4. ASAAS_WEBHOOK_TOKEN (validação de webhook de entrada)
- **Uso:** autentica o POST do Asaas em `/api/public/webhook/asaas`.
- **Risco:** com o token, forjar eventos de pagamento (mitigado hoje — token presente).
- **Passos (dois lados):** definir novo token **no painel Asaas (config do webhook)** E no `app.env` → `up -d app`. Os dois precisam bater.
- **Verificar:** um evento real/sandbox chega e é aceito; um POST sem token é rejeitado.
- **Nota:** casa com o hardening futuro do PAY-01 (fail-closed). **Blast radius:** webhooks rejeitados se os lados divergirem — sincronizar.

### 5. CRON_TOKEN (autoriza endpoints de cron)
- **Uso:** `/api/cron/*` (limpeza de reservas, carrinho abandonado, expirar ações IA).
- **Risco:** disparar rotinas de mutação.
- **Passos (dois lados):** novo token no `app.env` E no agendador que chama os endpoints (crontab/scheduler do servidor) → `up -d app`.
- **Verificar:** uma chamada de cron autenticada retorna 200; sem token → 401/503.
- **Blast radius:** crons param se o chamador não for atualizado junto.

### 6. Credencial do banco (Postgres)
- **Uso:** `DATABASE_URL` da app; `POSTGRES_PASSWORD` do serviço `db`.
- **Risco:** acesso total aos dados.
- **Passos (coordenado):** `ALTER USER <user> WITH PASSWORD '<novo>';` no Postgres → atualizar `DATABASE_URL`/`POSTGRES_PASSWORD` no `app.env` (e no env do serviço `db`, se aplicável) → `up -d` (app e, se necessário, db). Atualizar qualquer outro consumidor (backups, docs app se compartilha).
- **Verificar:** app conecta (`Ready` + query ok); backup script ainda autentica.
- **Blast radius:** app perde o banco se os lados divergirem — fazer numa janela curta e coordenada.

### 7. AUTH_SECRET (assinatura das sessões JWT) — POR ÚLTIMO
- **Uso:** assina/valida os JWT de sessão (Auth.js).
- **Risco:** forjar sessão de admin se vazado.
- **Passos:** gerar novo (`openssl rand -base64 32`) → substituir `AUTH_SECRET` no `app.env` → `up -d app`.
- **Efeito:** **todas as sessões são invalidadas** — todo mundo faz login de novo. Fazer fora do horário de pico.
- **Verificar:** login novo funciona; sessão antiga é rejeitada.

---

## Regras
- **Não exibir valores** em logs, commits, chats ou neste documento.
- **Não** commitar segredos no git (`app.env` fica fora do repo).
- Trocar **um de cada vez**, verificando antes do próximo.
- Invalidar o antigo **só depois** de confirmar o novo funcionando.
- Registrar data/hora de cada rotação (sem o valor) para trilha de auditoria.

---

## Passo a passo operacional (PREPARADO — NÃO executar ainda)
> Executar só com o OK do Bruno, **um segredo por vez**, com **health check depois de cada troca**.
> Recarregar env = `cd /opt/casaroxa && docker compose up -d app` (recria o app com o novo `app.env`).

### Health check padrão (rodar após CADA rotação)
```bash
docker ps --filter name=casaroxa-app --format '{{.Status}}'                 # Up
docker logs --tail=20 casaroxa-app-1 2>&1 | grep -E "Ready|FAXINEIRO|error" # Ready + faxineiro, sem erro
curl -s -o /dev/null -w '%{http_code}\n' https://gestao.casaroxa.com.br/login   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://casaroxa.com.br/               # 200
```
+ o teste específico do serviço rotacionado (ver cada item abaixo). Se qualquer um falhar → reverter a var no `app.env` e `up -d app`.

### Ordem e teste específico
1. **Asaas** → gerar nova key no painel → `app.env` → `up -d app` → health + criar 1 cobrança sandbox → **revogar antiga**.
2. **WhatsApp/WuzAPI** → rotacionar token/instância → `app.env` → `up -d app` → health + enviar 1 msg de teste → invalidar antigo.
3. **Anthropic** → nova key no console → `app.env` → `up -d app` → health + 1 msg no `/assistente` → **revogar antiga** + reforçar limite de gasto.
4. **ASAAS_WEBHOOK_TOKEN** (dois lados) → novo token no painel Asaas **e** no `app.env` → `up -d app` → health + evento sandbox aceito / POST sem token 401.
5. **CRON_TOKEN** (dois lados) → novo no `app.env` **e** no agendador que chama `/api/cron/*` → `up -d app` → health + 1 chamada de cron autenticada 200 / sem token 401/503.

### 6. PostgreSQL — via NOVA ROLE (preferido; hoje a app usa o superuser `postgres`)
> Melhora a segurança: a app deixa de usar superuser. **Sem valores no doc.**
```sql
-- no casaroxa-postgres-1 (psql -U postgres -d casa_roxa):
CREATE ROLE casaroxa_app LOGIN PASSWORD '<NOVO>';                 -- nova credencial
GRANT CONNECT ON DATABASE casa_roxa TO casaroxa_app;
GRANT USAGE, CREATE ON SCHEMA public TO casaroxa_app;
GRANT ALL PRIVILEGES ON ALL TABLES    IN SCHEMA public TO casaroxa_app;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO casaroxa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES    TO casaroxa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO casaroxa_app;
```
Depois:
1. Atualizar `DATABASE_URL` no `app.env` para a **nova role** → `up -d app`.
2. **Validar:** app conecta (`Ready`), migrate/queries ok, health check verde, `prisma migrate status` ok.
3. Só então **revogar/derrubar** a credencial antiga (ou trocar a senha do `postgres` e removê-lo do `DATABASE_URL`). Atualizar backups/scripts que usavam a credencial antiga.
> Fazer numa janela curta e coordenada (app perde o banco se os lados divergirem).

### 7. AUTH_SECRET — POR ÚLTIMO
> **Invalida TODAS as sessões** — todos re-logam. Fazer fora do pico.
```bash
openssl rand -base64 32     # gerar novo (não exibir/registrar o valor)
```
→ substituir `AUTH_SECRET` no `app.env` → `up -d app` → health + **login novo funciona** + sessão antiga rejeitada.

### Trilha de auditoria (registrar por rotação, SEM o valor)
`data/hora | segredo | provedor | resultado do health check | antigo revogado (s/n)`

---

## ✅ TRILHA A — CONCLUÍDA (2026-08-26) — verificação read-only final (sem valores)
Todos os 7 segredos rotacionados em produção; imagem `release-20260826-1d196e7`, app Up 0 restarts.

| Verificação | Resultado |
|---|---|
| Asaas (nova key) — `/myAccount` | **HTTP 200** ✅ |
| Asaas key antiga | **revogada** ✅ |
| WhatsApp/WuzAPI (novo token) — `/session/status` + envio de teste | **200 / "Sent"** ✅ |
| WuzAPI token antigo | **substituído** (regerar invalida) ✅ |
| Anthropic (nova key) — `/v1/models` | **HTTP 200** ✅ |
| Anthropic key antiga | **revogada** ✅ |
| ASAAS_WEBHOOK_TOKEN (novo) | app aceita **200 / sem token 401** ✅ |
| CRON_TOKEN (novo) | **200 c/ token / 401 sem** ✅ |
| PostgreSQL — `current_user` do app | **`casaroxa_app`** (não-superusuário) ✅ |
| Role antiga `casaroxa` | **`rolsuper=false`, `rolcanlogin=false`** (desabilitada) ✅ |
| AUTH_SECRET (novo) | carregado (len ok); `/login` 200, `/api/auth/session` 200; sessões antigas invalidadas (efeito esperado) ✅ |
| Login ADMIN / OPERADOR + requireRole | infra OK + **AUTH-02 (requireRole revalida role no banco) LIVE** no commit deployado; **login funcional ADMIN/OPERADOR confirmado operacionalmente pelo Bruno** |

**Status: TRILHA A = CONCLUÍDA.** Nenhum valor de segredo exibido em nenhum momento.
Pendências operacionais do Bruno (não bloqueiam): confirmar evento de teste no painel de webhooks do Asaas; apagar chaves do arquivo em texto do OneDrive → gerenciador de senhas.
**SUPPLY-01 permanece MITIGATED / UNDER OBSERVATION** (build limpo no ar; injetor não erradicado; watchdog/rastreador ativos).
