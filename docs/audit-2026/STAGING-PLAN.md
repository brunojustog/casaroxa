# STAGING-PLAN — Ambiente isolado para validar findings (Track B)

> **Objetivo:** ambiente **100% isolado** onde a gente reproduz os P1 por teste (falhando primeiro), aplica a correção e prova que passou — **sem nunca tocar produção** e **sem risco de supply-chain** (não copiar artefatos da prod).
> **Regra de ouro:** staging **nunca** aponta pro banco, Asaas, WhatsApp, Push ou Anthropic de produção. Segredos próprios. Dados sintéticos.

## 1. Isolamento (o que muda vs produção)
| Recurso | Produção | Staging |
|---|---|---|
| **PostgreSQL** | volume/prod | **banco separado** (`casaroxa_staging`), volume próprio, **nunca** a connection string de prod |
| **Dados pessoais** | reais | **sintéticos/sanitizados** (nenhum CPF/telefone/e-mail real) |
| **Asaas** | produção | **sandbox** (`https://sandbox.asaas.com`, API key de sandbox) |
| **WhatsApp** | Cloud API real | **mock/desligado** (`WA_ENABLED=false` → adapter que só loga) |
| **Push (web-push)** | VAPID real | **desligado/mock** (`PUSH_ENABLED=false`) |
| **Anthropic** | chave real | **mock** (respostas fixas) **ou** teto duro (`AI_MONTHLY_CAP_USD` baixo) |
| **Domínio/host** | casaroxa.com.br / gestao. | `staging.casaroxa.com.br` (ou porta local isolada) |
| **Cron** | crons de prod | crons próprios do staging (ou desligados) |
| **Volumes/logs** | prod | prefixo `staging_` separado |
| **Segredos** | `.env` de prod | `.env.staging` próprio (AUTH_SECRET/CRON_TOKEN/tokens novos) |

## 2. Como construir (determinístico, sem herdar o vírus)
1. **NÃO** copiar `node_modules`, `.next`, caches ou a imagem de produção (evitar herdar o injetor — ver `03-SUPPLY-CHAIN-INCIDENT.md`).
2. Clonar o git **limpo** → `rm -rf node_modules package-lock.json` → `npm install` do zero (versões atualizadas/auditadas). `npm audit` = 0 high/critical antes de seguir. *(Isto já é o clean-room rebuild da Fase 0 — staging e cura do vírus compartilham o mesmo passo.)*
3. `docker compose -f docker-compose.staging.yml up -d db` → Postgres isolado.
4. `DATABASE_URL=<staging> npm run db:push` → schema.
5. `DATABASE_URL=<staging> npm run seed:staging` → **fixtures** (abaixo).
6. Subir app com `.env.staging`. Rodar `vitest` (32 testes atuais devem passar) + a nova matriz de regressão.
7. **Recriação do zero** documentada em um único script (`scripts/staging-up.sh`) — idempotente.

## 3. Fixtures mínimas (seed determinístico, dados sintéticos)
- **Usuários:** 1 ADMIN (`admin@staging.local`), 1 OPERADOR (`op@staging.local`).
- **Clientes:** Cliente A e Cliente B (telefones/CPF fake válidos p/ dígito verificador, ex. faixa reservada).
- **Catálogo:** 3 ingredientes, 1 produto com ficha técnica, 1 combo, 1 ComboAddon.
- **Estoque:** saldo inicial conhecido no produto (p/ testar baixa).
- **Cupom:** 1 cupom de **uso único** (p/ DATA-005).
- **Caixa:** 1 SalesSession fechável (p/ DATA-004).
- **Encomenda:** 1 OrderRequest pendente (p/ DATA-003).
- **Venda + pagamento online:** 1 Sale com Payment Asaas sandbox pendente (p/ DATA-006/007 e PAY-01).

## 4. O que validar (cada um vira teste que FALHA primeiro — ver `12-REGRESSION-MATRIX.md`)
DATA-001/002/003/004/005/006/007 · PAY-01 (sem token/token errado/certo/replay/concorrência) · PAY-03/04 (Cliente A acessando recurso do Cliente B) · AI-01 (OPERADOR chamando tool destrutiva) · AI-02 (prompt injection via `customerName`).

## 5. Critério de "pronto"
Staging recriável do zero por 1 comando · fixtures carregadas · `vitest` verde · cada teste de reprodução **falha** exibindo o bug (prova da vulnerabilidade) **antes** de qualquer correção.

## 6. Decisão do Bruno necessária (bloqueia execução)
- **Onde hospedar:** (a) local na minha máquina (Docker) — mais rápido, isolado, zero custo; (b) subdomínio `staging.casaroxa.com.br` no mesmo Hetzner (isolado por rede/volume) — mais próximo de prod, exige recurso do servidor; (c) VPS separada.
- **Recomendo (a) local** para os testes de concorrência/reprodução (não precisa de domínio público) e, se quiser um ambiente navegável, (b) depois. Aguardo o OK pra provisionar.
