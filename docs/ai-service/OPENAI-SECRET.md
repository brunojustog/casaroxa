# Credencial da OpenAI — mecanismo e rotação

## O que a infra realmente usa (descoberto, não presumido)

**Docker Swarm está INATIVO neste host.** A infra roda `docker compose` puro:
`docker secret` não existe, não há `/run/secrets` montado.

Hoje os segredos são **variáveis de ambiente em texto claro**, vindas de
`/opt/casaroxa/docker-compose.yml` + `/opt/casaroxa/.env` (modo 0600, root).

> A memória do projeto dizia "Docker Swarm". Estava desatualizada — corrigida.

### Por que isso importa

Segredo em variável de ambiente aparece em `docker inspect`. Durante esta própria
investigação, um `docker inspect` de rotina imprimiu `PUSH_VAPID_PRIVATE` em claro,
porque minha redação usava lista de **bloqueio** por nome (`KEY|SECRET|PASSWORD|TOKEN`) e
esse nome não casava. Lista de bloqueio é a abordagem errada para credencial.

## Mecanismo escolhido

Compose puro **suporta secrets de arquivo sem Swarm** — monta em `/run/secrets/<nome>`.
Isso atende à preferência do GO (arquivo montado, não literal na stack) sem trocar o
modelo de deploy.

```yaml
secrets:
  casaroxa_openai_api_key:
    file: /opt/casaroxa/secrets/openai_api_key   # 0600, root, fora do git

services:
  app:
    secrets: [casaroxa_openai_api_key]
```

Nome do secret em staging: **`casaroxa_openai_api_key_staging`**

## Precedência no app

```
OPENAI_API_KEY_FILE (ou /run/secrets/casaroxa_openai_api_key)
  → OPENAI_API_KEY (só ambiente local seguro, nunca commitado)
    → indisponível
```

Indisponível = **fail closed**: sem saída para o cliente, erro interno seguro. Nunca cai
para Anthropic, nunca cai para o atendente context-stuffed legado.

## Observabilidade da credencial

O único observável é:

```
credencial configurada = sim | não
```

O valor nunca é logado, nunca volta em erro, nunca entra em snapshot de teste — **nem
parcialmente**. Prefixo de chave ainda é chave.

## Rotação

Trocar o conteúdo do arquivo e reiniciar o container. **Sem rebuild de imagem, sem
alteração de código, sem commit.** O app relê a cada 60 s (TTL curto), então a rotação
vale mesmo sem restart na maioria dos casos.

## Estado atual

```
EXTERNAL_SECRET_VALUE_REQUIRED
secret destination = arquivo montado via compose → /run/secrets/casaroxa_openai_api_key
secret name        = casaroxa_openai_api_key_staging
secret present     = NÃO
produção           = nenhum secret de OpenAI criado (proibido nesta fase)
```
