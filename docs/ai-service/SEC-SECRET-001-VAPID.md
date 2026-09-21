# SEC-SECRET-001 · chave privada VAPID exposta durante inspeção de infraestrutura

**Data:** 2026-09-21 · **Status:** caracterizado, **rotação NÃO executada** (aguarda GO próprio)

---

## O que aconteceu

Durante o discovery do mecanismo de secrets da Fase D.1, rodei `docker inspect` no
container de produção para descobrir como os segredos chegam à aplicação. Redigi a saída
com uma lista de **bloqueio** por nome:

```
KEY | SECRET | PASSWORD | TOKEN | URL
```

`PUSH_VAPID_PRIVATE` não casa com nenhum desses termos. A chave privada foi impressa em
claro no transcript da conversa.

**A causa não foi descuido pontual — foi a abordagem errada.** Lista de bloqueio exige
adivinhar todos os nomes que uma credencial pode ter; basta um não previsto para vazar. O
correto é lista de **permissão**: mostrar apenas o que se sabe ser inócuo.

O mesmo problema de fundo que motivou o resto desta fase: segredo em variável de ambiente
aparece em `docker inspect`, e `docker inspect` é um comando de rotina.

---

## Impacto real

| | |
|---|---|
| Credencial | chave **privada** do par VAPID (Web Push) |
| Serviço | notificações push da Casa Roxa (PWA) |
| Onde é usada | `src/server/services/push.service.ts`, `/api/public/push/key` |
| Inscrições de clientes afetadas | **77** |
| Inscrições de admin | 1 |
| Envios já realizados | 5 |

### O que a chave permite a quem a tiver

- **Assinar requisições Web Push** para os endpoints já inscritos — ou seja, enviar
  notificação que o navegador do cliente aceita como sendo da Casa Roxa.

### O que ela **não** permite

- Não dá acesso ao banco, ao servidor, ao WhatsApp nem a dado de cliente.
- Não decifra conteúdo de push (isso usa `p256dh`/`auth` de cada inscrição, que **não**
  vazaram).
- Não permite descobrir novos endpoints — só atinge quem já está inscrito, e apenas se o
  atacante também obtiver os endpoints, que estão no banco e não vazaram.

**Leitura honesta:** exposição real, severidade **moderada**. O vetor prático exige o
atacante ter *também* os endpoints de inscrição. Não é emergência, mas é credencial
queimada e deve ser trocada.

---

## Onde o par vive

- **Privada:** `PUSH_VAPID_PRIVATE`, variável de ambiente do container de produção,
  definida em `/opt/casaroxa/docker-compose.yml`.
- **Pública:** servida por `/api/public/push/key` para o navegador se inscrever.
- **Inscrições:** `CustomerPushSubscription` (endpoint, p256dh, auth) e
  `PushSubscription`.

---

## Procedimento de rotação (proposto, não executado)

1. Gerar par novo (`web-push generate-vapid-keys`), **sem imprimir a privada em terminal
   compartilhado**.
2. Gravar a privada pelo mesmo mecanismo de arquivo adotado para a OpenAI —
   `/opt/casaroxa/secrets/`, 0600 — em vez de variável de ambiente. Assim ela deixa de
   aparecer em `docker inspect` e o incidente não se repete por outro nome.
3. Atualizar a pública servida por `/api/public/push/key`.
4. Reiniciar o app.
5. **Limpar as inscrições antigas** (`CustomerPushSubscription`, `PushSubscription`): elas
   estão atreladas ao par antigo e deixam de funcionar.

### Consequência para o cliente

As 77 inscrições **param de receber push** até o cliente reabrir o app e reassinar. Isso é
silencioso — ninguém recebe aviso de que parou.

Por isso a rotação tem impacto comercial, não só técnico: se for feita numa véspera de
fim de semana, os avisos de encomenda pronta não chegam para quem ainda não reabriu o app.
**Melhor janela: começo de semana, com a loja fechada.**

### Rollback

Voltar a chave antiga é possível (basta restaurar o valor), mas **não faz sentido**: a
antiga está queimada. Se a rotação der errado, o caminho é corrigir para frente. As
inscrições apagadas não voltam — os clientes reassinam.

---

## Recomendação

Rotação em **GO separado**, agendada para início de semana, junto com a migração do
`PUSH_VAPID_PRIVATE` de variável de ambiente para arquivo — assim o conserto elimina a
classe do problema, não só a instância.

---

## Correção já aplicada à prática

Toda inspeção de ambiente passa a usar lista de **permissão**. Nenhuma variável de
ambiente foi impressa após este incidente, e a regressão `sec-secret-002` procura o
**valor** plantado em tudo que o sistema produz — não nomes suspeitos.
