# 03 — Incidente de Supply-Chain / EtherHiding (Fase 0)

> **Pergunta a responder:** *qual código executa a injeção, como entrou no artefato/runtime, e conseguimos produzir um build limpo reproduzível?*
> **Regra:** faxineiro/vigia são **contenção**, não cura. Evidências preservadas antes de qualquer limpeza.

## 1. Resumo do incidente
Malware **EtherHiding**: `<script src="data:text/javascript;base64,…">` injetado no `<head>` (logo após o polyfill do Next). O payload consulta um contrato **BSC** (`0xE75744C53eC0914fE9bE92847019D3d7122B6b77`, método `0x6d4ce63c`) via RPCs bnbchain/binance, baixa o 2º estágio da blockchain e roda `eval(atob(...))` — drainer/redirect. Cloaked (só navegador desktop real), **injeção em runtime SSR**, **acionada por data** (dorme e reativa).

## 2. Estado atual (evidência preservada — nada limpo)
- **Site limpo neste momento** (check direto no container: sem `data:text/javascript`).
- **Captura preservada:** `/var/log/casaroxa-injection-20260822T084201Z.html` (95 KB, payload completo do dia 22/08).
- **Detecções do vigia:** 3 registradas em `/var/log/casaroxa-watchdog.log` (21/08 07:00+08:00, 22/08 08:42).
- **Imagem em execução:** `casa-roxa-gestao:vendas-pgto` · imageID `sha256:36312699c614…` · criada 2026-08-23T16:17Z.
- **Contenção ativa:** `src/instrumentation.ts` (faxineiro remove a injeção da resposta + rastreador loga re-patch) + cron `watchdog-injection.sh` (3 min, salva evidência, reinicia, alerta WhatsApp).

## 3. Achados da Fase 0 (com evidência)
### SBOM (`docs/audit-2026/SBOM.json`)
- **673 pacotes.** Proveniência: **672 de `registry.npmjs.org`** (todos com `integrity` hash) + **1 (`xlsx@0.20.3`) de `cdn.sheetjs.com`**. Nenhum git/URL/registro pirata. → o malware **não** vem de registro falso; está no código publicado de um pacote npm **ou** foi fixado por um lock envenenado.

### 🚩 SUPPLY-05 (P1) — Lock do git ≠ lock do build (o commitado é o ENVENENADO)
- `package-lock.json` **commitado no git** tem sha256 `0f799e28c570756b…` = **a linhagem envenenada** (idêntico ao antigo `package-lock.OLD.json` visto no servidor).
- O build de produção (server `/opt/casaroxa/rebuild2`) usa um lock **diferente**, `e35158d2181b097e…` (o "limpo" manual). Os deploys extraem só `src/` do git-archive e **preservam** o lock do rebuild2.
- **Consequência:** (a) qualquer build a partir do **git** (CI, dev novo, clone) instala as dependências **envenenadas** → reinfecção. É exatamente por isso que o **CI está congelado**. (b) A fonte-de-verdade diverge: git ≠ inputs reais do build de produção. (c) O lock "limpo" `e35158` **NÃO está no git** — mora só no servidor.

### ⚠️ A "cura" (deps-novas → e35158) NÃO removeu a raiz
- A imagem de produção (deps `e35158`) **reinfectou** em 21–22/08. Logo o pacote malicioso **sobrevive** também no lock "limpo" `e35158` — a troca de 169 pacotes não pegou o injetor.

### SUPPLY-04 (P1) — 13 vulnerabilidades conhecidas (4 críticas, 7 altas)
`npm audit`: **CRÍTICAS** — `@auth/core` (homoglyph @ bypass), `next-auth`, `next` (DoS via Server Actions), `jspdf` (ReDoS). **ALTAS** — `postcss` (XSS via `</style>`), `sharp`/libvips (CVE-2026-33327/8, 35590/1), `brace-expansion`, `js-yaml`, `jspdf-autotable`, `nanoid`, `vite`. As de `next-auth/@auth/core` reforçam AUTH-01/02. Precisam de atualização no clean-room rebuild.

### SUPPLY-03 (P2) — Build sem proveniência
- A imagem **não carimba commit nem labels** (`.Config.Labels = null`, sem `/app/COMMIT`). Impossível amarrar uma imagem em execução ao commit-fonte → forense e auditoria de artefato prejudicadas.

### Injetor: fileless/obfuscado — busca estática não acha (confirmado)
- Grep no container e no repo por: assinatura base64 do loader, `bnbchain`/`data-seed-prebsc`, endereço do contrato, `0x6d4ce63c`, patch de `ServerResponse.prototype` no boot → **tudo vazio**. O rastreador do faxineiro confirmou que no boot `write/end` são as funções **padrão do Node** (não patchadas). ⇒ o injetor **constrói o payload dinamicamente em runtime** (RPC hosts, contrato, base64 tudo montado on-the-fly) e provavelmente hooka o render/response só quando a condição de data dispara. **Análise estática por grep não é suficiente** para este injetor.

## 4. Respostas parciais à pergunta da Fase 0
- **Qual código injeta?** Ainda **não identificado estaticamente** (fileless/obfuscado). O caminho determinístico de identificação é a **captura ao vivo**: o rastreador (`instrumentation.ts`) já loga stack + re-patch quando a injeção dispara; a próxima ativação (é por data) deve revelar o módulo. Recomendo **reforçar o rastreador** para, ao detectar, dumpar o `require.cache`/stack do frame que montou o `<script data:>`.
- **Como entrou?** Via **pacote npm de registro legítimo com versão comprometida** fixada no lock (sobrevive a reinstall porque está no código publicado) — a proveniência é npm-oficial, então não é registro pirata; é uma **versão** maliciosa pinada. O lock envenenado no git é o vetor de persistência/reinfecção.
- **Build limpo reproduzível?** **Ainda não** — sem proveniência (commit), git-lock ≠ deploy-lock, e o lock atual tem 13 CVEs + o injetor não-erradicado.

## 5. Plano de clean-room rebuild (a executar em máquina limpa/CI isolado)
1. **Preservar** (feito): lock atual, imagem em execução, capturas de injeção, log do vigia. Arquivar sha256 de tudo.
2. **Máquina limpa** (não copiar node_modules/.next/cache/imagem da produção): `rm -rf node_modules package-lock.json`; `npm install` do zero puxando versões **atualizadas e auditadas** (resolve os 13 CVEs, incl. next/next-auth/@auth/core/sharp).
3. **`npm audit` tem que ficar limpo** (0 high/critical) antes de prosseguir.
4. **Fixar versões** e **commitar o lock NOVO no git** (substituindo o `0f799e` envenenado) → reunifica git = build.
5. **Build com proveniência:** carimbar o commit git como **label** da imagem + `/app/COMMIT`.
6. **Deploy + monitorar** com o rastreador. **N dias sem detecção = curado.** Se reinfectar, a captura ao vivo do rastreador identifica o módulo exato → remover/fixar a versão específica.
7. **Reativar o CI** só depois do lock limpo commitado + build reproduzível verificado.

> Faxineiro e vigia **permanecem** como rede de segurança durante todo o processo, mas a métrica de cura é **dias sem detecção com deps limpas e proveniência**, não a ausência do payload na resposta (que o faxineiro mascara).

## 6. Bônus da descoberta
Existe suíte de testes **vitest com 32 testes** (payment + CPF/CNPJ + Asaas) — base para a matriz de regressão (ver `12-REGRESSION-MATRIX.md`).
