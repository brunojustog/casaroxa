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
