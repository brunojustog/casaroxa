# Phase G0.8-PRE — incidente de segredo, telefone canônico e vazamento de produtos ocultos

**Data:** 2026-09-24 · **Commit:** `6d47b26` · **Produção: 0 mutações, nenhum deploy.**

---

## Veredito

> ### **READY FOR FULL NEW-AGENT INERT DEPLOY — com uma ação pendente do Bruno**
>
> Os três itens técnicos estão fechados. Falta **revogar a chave exposta**, que é ação no
> painel da Anthropic e não posso fazer por você.

---

## 1. Entrega §F

```
G0.8-PRE COMMIT                 = 6d47b26

ANTHROPIC INCIDENT
  chave exposta                 = a do .env LOCAL   · fingerprint 85ac154d3da2
  chave de PRODUÇÃO             = OUTRA, não exposta · fingerprint a4a89f2dd656
  exposure surfaces             = .env local (fonte) + 1 transcrição local do Claude
                                  NÃO no git · NÃO no histórico de shell · NÃO em
                                  docs/tests/scratchpad · NÃO em produção
  rotation required             = SIM, só da chave 85ac154d3da2
  old key revoked               = NÃO AINDA — ação pendente do Bruno (§3)
  new key validated             = pendente da revogação

test secret isolation           = FECHADO — SDK real fora do grafo das 4 suítes
                                  + limpeza pós-dotenv · 12 regressões duras

phone matcher before            = endsWith nos dois sentidos, sobre dígitos crus
phone matcher after             = lerAllowlist + mesmoTelefone (DDD+número exatos,
                                  tolerância CONTROLADA do nono dígito)
current prod phone behavior diff= 0   (5514996632710 continua elegível)
arbitrary suffix match possible = NÃO

AI-SAFE-002 before              = 235 produtos no contexto do legado (150 ocultos)
AI-SAFE-002 after               = 85 produtos — a mesma autoridade do site
hidden products reaching legacy = 0 (com a correção; em produção ainda são 150)

F2 behavioral diff              = 0 (diff vazio vs b50cb24)

global gates                    = tsc 0 · lint 0 · audit 0
                                  unit 660/46 · components 201/21
                                  security 430/38 · integration 676/75

production mutations            = 0

READY FOR FULL NEW-AGENT INERT DEPLOY? = SIM, após a revogação da chave
```

---

## 2. A — o incidente, e a correção da premissa do GO

O GO pediu para tratar `ANTHROPIC_API_KEY` como comprometida. O inventário mostrou algo
que muda o escopo, e vale dizer com todas as letras:

```
chave exposta (a que eu imprimi)   fingerprint 85ac154d3da2   ← .env LOCAL
chave de produção                  fingerprint a4a89f2dd656   ← app.env no host
                                   SÃO CHAVES DIFERENTES
```

O ensaio da G0.7 rodou na minha máquina, com o `.env` local. A chave de produção **não foi
exposta** e não precisa rotacionar. A exposta **precisa** — ela autentica (verificado:
HTTP 200 agora mesmo) e é uma credencial válida na conta da Anthropic.

### Inventário por superfície (§A1) — sem exibir valor

```
repositório, fora de .env ............. NOT FOUND
.env local ............................ FOUND   (é a fonte)
.env.staging .......................... NOT FOUND (lá há só um placeholder de 19 chars)
.env alguma vez commitado ............. NOT FOUND
valor real em qualquer commit ......... NOT FOUND
formas "sk-ant-" no histórico ......... só "sk-ant-teste-fake" e o prefixo literal
~/.bash_history ....................... NOT FOUND
PowerShell PSReadLine ................. NOT FOUND
tests/ · docs/ · scratchpad ........... NOT FOUND
transcrições locais do Claude ......... FOUND (1 arquivo)   ← a exposição real
produção: app.env + 20 backups ........ FOUND, todos 600 root:root, chave DIFERENTE
logs do container ..................... NOT FOUND
```

Ferramenta: `scripts/inventario-segredo.sh` — lê o valor para uma variável, usa-o como
padrão via **stdin** do `grep -f -`, e reporta só FOUND/NOT FOUND. Nunca em `argv`, nunca
em arquivo, nunca impresso.

---

## 3. A2 — o que falta, e é só isso

**Ação sua, no painel da Anthropic** (não posso e não devo fazer por você):

1. Abrir <https://console.anthropic.com/settings/keys>.
2. Localizar a chave em uso na sua máquina de desenvolvimento — a que está em
   `F:\Projetos\casa-roxa-gestao\.env`. Se houver mais de uma, dá para confirmar qual é
   pelo fingerprint: `node scripts/verificar-chave-anthropic.mjs .env` imprime
   `85ac154d3da2`.
3. **Criar uma chave nova** e copiá-la.
4. **Revogar/deletar a antiga.**

**Instalar a nova sem expor:** abra `F:\Projetos\casa-roxa-gestao\.env` num editor e troque
o valor da linha `ANTHROPIC_API_KEY=`. Não cole a chave no chat, não passe como argumento
de comando, não use `echo`.

**Depois, verificar** (o script só imprime status HTTP e fingerprint):

```bash
node scripts/verificar-chave-anthropic.mjs .env
```

Esperado: `HTTP 200 → UTILIZÁVEL` para a nova. Se você guardar a antiga num arquivo
temporário, o mesmo script deve dar `HTTP 401 → REVOGADA / INVÁLIDA` — e aí é só apagar o
arquivo.

**Produção não precisa de nada.** A chave de lá é outra, nunca saiu do host, e os 21
arquivos que a contêm são todos `600 root:root`.

---

## 4. A3 — por que o isolamento anterior não era isolamento

```
delete process.env.ANTHROPIC_API_KEY   ← antes dos imports
import "@prisma/client"                ← carrega .env e REPOVOA process.env
→ chave real de volta
→ chamada real aberta
```

A lição não é "apaguei na hora errada". É que **apagar variável é uma defesa que depende da
ordem em que os módulos carregam** — e ordem de carregamento não é algo que se controle ao
escrever um teste novo daqui a seis meses.

A defesa agora é estrutural, em duas camadas:

```
1. o SDK REAL não está no grafo
   @anthropic-ai/sdk  →  tests/fakes/provedor-proibido.ts   (nas 4 suítes)
   openai             →  idem
   Instanciar lança, com mensagem que ensina a saída correta (vi.mock no arquivo).

2. limpeza DEPOIS do dotenv
   tests/setup-segredos.ts importa @prisma/client PRIMEIRO, limpa DEPOIS.
   Escotilha explícita: AI_TEST_ALLOW_REAL_PROVIDER=1 — nenhum teste usa.
```

12 regressões duras, incluindo a que **reproduz o incidente**: "importar `@prisma/client`
NÃO traz a credencial de volta". Se alguém inverter a ordem outra vez, fica vermelho.

Detalhe que custou uma iteração: alias em **objeto** casa por prefixo, e isso quebrava
`openai/helpers/zod` (virava `<fake>/helpers/zod`). A forma de **array com regex**
(`^openai$`) bloqueia o cliente sem sequestrar os subcaminhos do pacote.

---

## 5. B — PHONE-ELIGIBILITY-HARDENING fechada

```
antes:  telefone.endsWith(p) || p.endsWith(telefone)     sobre dígitos crus
depois: lerAllowlist(lista) + mesmoTelefone(p, telefone)
```

Nenhum algoritmo novo: é o **mesmo núcleo** que o rollout do agente novo já usava
(`src/domain/ai-rollout.ts`). Era a duplicação — duas definições de "este telefone está na
lista" — que permitia os dois se comportarem diferente sem ninguém notar.

### O número do Bruno continua valendo (§B2)

```
raw em produção   5514996632710
canônico          14996632710
elegível antes    SIM      elegível depois   SIM
```

Produção tem 212 telefones de 13 dígitos e 4 de 12 (formato antigo, sem o nono). A
tolerância do nono dígito é justamente para esses 4 — e é controlada: exige **mesmo DDD**,
o `9` na posição certa e os 8 dígitos finais iguais.

### Fixtures adversariais (§B3)

```
canônico exato ................. CASA
formatado ...................... CASA
variante do nono dígito ........ CASA   (tolerância controlada)
sufixo compartilhado ........... NÃO CASA
número parcial ................. NÃO CASA
outro DDD, mesmo final ......... NÃO CASA  (11, 21, 31, 47, 85)
vazio / lixo ................... NÃO CASA
lista com número curto ("9999")  NÃO CASA — não vira curinga
```

O teste que na G0.7 **afirmava** a frouxidão ("sufixo casa — herdado, não introduzido
aqui") agora afirma o contrário. Era honesto documentar; é melhor ter fechado.

---

## 6. C — AI-SAFE-002, medido em produção

```
filtro ANTIGO (active + salePrice > 0) .... 235 produtos
filtro NOVO   (PUBLICAMENTE_A_VENDA) ......  85 produtos
ocultos que vazam para o prompt hoje ...... 150
```

A correção está pronta nesta branch e verde (31 testes). **Ainda não está em produção** —
foi deliberadamente excluída da G0.7, e este GO não autoriza deploy.

O raio de alcance do vazamento hoje é pequeno: o atendente legado só responde ao seu
telefone de teste. Mas são 150 itens ocultos descritos como ofertáveis no prompt.

### Observação sobre a Coxa, sem tocar em nada

As **8** variações de Coxa estão `showInMenu=false` em produção agora — inclusive as
"2/4/6 un." que o meu registro dava como publicadas na RC3-B. Não alterei o catálogo (§G);
só estou apontando que o estado atual difere do que estava anotado. Com a correção, todas
ficam fora do contexto do legado, que é o resultado pedido em §C1.

---

## 7. O que NÃO foi feito (§D / §G)

```
agente de cliente deployado ..... NÃO
segredo OpenAI provisionado ..... NÃO
allowlist nova .................. NÃO
marca d'água ativada ............ NÃO
resposta do agente novo ......... NÃO
catálogo alterado ............... NÃO
G1 iniciada ..................... NÃO
```

Produção segue em `09b2d2e`, restarts 0.
