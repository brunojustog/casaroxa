# 08 — Clean-room rebuild: resultado PRELIMINAR (entregável C, TRILHA 2)

> Objetivo desta etapa: **candidato** a build limpo, auditável e reproduzível. **NÃO houve deploy. CI não reativado. Imagem de produção intacta.**
> Ambiente efêmero: diretório novo no scratchpad, **só o `package.json` do HEAD** copiado; `npm install --ignore-scripts` (não roda postinstall/scripts — segurança); **nada de node_modules/.next/cache/imagem/volume da produção** foi copiado.

## 1. Os três locks (preservados + hashes)
| Lock | sha256 | pacotes | Observação |
|---|---|---|---|
| **git** (`package-lock.json` do repo) | `0f799e28c570756b…` | 623 | **ENVENENADO** (linhagem que reinfectou; = antigo `package-lock.OLD.json`) |
| **prod** (`/opt/casaroxa/rebuild2`) | `e35158d2181b097e…` | 630 | "limpo" manual — **também reinfectou** em 21-22/08; **não está no git** |
| **cleanroom** (baseline novo) | `d5842f55362abe8b…` | 680* | gerado do zero das ranges do `package.json` |

\* contagem por método de SBOM (inclui todos os `node_modules/*` com versão). Preservados em `scratchpad/cleanroom/locks/`.

## 2. `npm audit`
- **Repo (git-lock):** 13 vulns — 4 críticas, 7 altas, 1 moderada, 1 baixa.
- **Cleanroom baseline:** **8 vulns — 4 críticas, 3 altas, 1 moderada.** As 4 **críticas persistem** porque estão **pinadas** no `package.json`: `next` (15.1.0, DoS Server Actions), `next-auth` (5.0.0-beta.25) + `@auth/core` (bypass @ homoglyph), `jspdf` (ReDoS). ⇒ resolver exige **bump explícito** de versão (passo seguinte).
- ⚠️ **`npm audit` limpo é gate de CVE, NÃO prova de remoção do malware** (o injetor pode não ter CVE registrado).

## 3. Diferenças entre os locks
- **git → cleanroom:** 163 versões mudaram (quase tudo **patch de tooling**: `esbuild 0.27.7→0.28.2`, babel, eslint, rolldown; runtime `@anthropic-ai/sdk 0.95.1→0.95.2`), 9 pacotes novos. Nota a investigar: `@nodable/entities 2.1.0 → 3.0.0` (major transitivo).
- **git ∩ prod (os dois que reinfectaram):** **461 pacotes com `name@version` idêntico** — o injetor sobreviveu à troca, então **está neste conjunto**.
- **idênticos nos 3 locks:** 458 (se o cleanroom reinfectar, o injetor está aqui).

## 4. Candidatos ao injetor (priorização pelos critérios definidos)
Dos 461 de `git∩prod`, **só 5 têm install-script** (`hasInstallScript` no lock):

| Pacote@versão | Roda no server? | SSR/runtime? | install/postinstall | native binding | Suspeita |
|---|---|---|---|---|---|
| **sharp@0.34.5** | sim | sim (`next/image`) | **sim** (baixa libvips) | **sim** | **ALTA** — postinstall baixa binário; CVE ativo (SUPPLY-04); roda no runtime |
| **@prisma/engines@5.22.0** | sim | — (build/CLI) | **sim** (baixa engine) | **sim** | média — postinstall baixa binário nativo |
| **prisma@5.22.0** (CLI) | build | não (dev/CLI) | **sim** | via engines | média |
| **@prisma/client@5.22.0** | sim | **sim** (toda query SSR) | **sim** (generate) | via engine | média |
| **fsevents@2.3.3** | **não** (macOS) | não | sim | sim | **descartado** (Linux não usa) |

**Leitura:** a via de install-script no Linux se resume a **sharp** e **prisma (engines/client)** — ambos baixam **binário nativo** no postinstall (vetor clássico de trojan de binário). **sharp** é o suspeito nº1 (postinstall + native + runtime via `next/image` + CVE ativo).

⚠️ **Ressalva importante:** o injetor é **runtime SSR que hooka a resposta HTTP** — e nem `sharp` nem `prisma` normalmente patcham `ServerResponse`. O vetor real pode ser um pacote **sem install-script** carregado no *bundle do servidor* (os outros 456 de `git∩prod`). Por isso **os 461 seguem sob investigação**; a captura ao vivo do rastreador (`instrumentation.ts`) na próxima ativação por data é o que aponta o módulo exato.

## 5. Proveniência
- **SBOM cleanroom** (`scratchpad/cleanroom/cleanroom-SBOM.json`): 680 pacotes — **679 de `registry.npmjs.org` + 1 (`xlsx`) de `cdn.sheetjs.com`**, todos com `integrity`. Nenhum host pirata (idem repo). ⇒ não é registro falso; é **versão** comprometida de pacote legítimo.
- **git commit atual:** `1b012c8`. **image digest:** N/A (rebuild com proveniência é o próximo passo — hoje a imagem de prod **não carimba** commit; SUPPLY-03).

## 5b. Bumps CONTROLADos aplicados (sem `npm audit fix --force`)
| Dep | De | Para | Motivo (CVE) | Breaking potencial | Impacto no código |
|---|---|---|---|---|---|
| **next** | 15.1.0 | **15.5.23** | DoS Server Actions (crit) | minor no mesmo major 15 — baixo | nenhuma mudança de API; validar `next build` |
| **next-auth** | 5.0.0-beta.25 | **5.0.0-beta.32** | `@auth/core` bypass @ (crit) + crits next-auth | churn entre betas Auth.js v5 — **moderado** | `auth.config.ts`/`auth.ts`; validar login |
| **sharp** | ^0.34.5 | **^0.35.3** | libvips CVE-2026-33327/8/35590/1 | 0.x "major" por convenção; API resize/toBuffer estável | `next/image` runtime — baixo |
| **jspdf** | ^2.5.2 | **^4.2.1** | ReDoS (crit) | **MAJOR 2→4** | só `pdf-exporter.ts` (já usa API funcional); validar PDF no build |
| **jspdf-autotable** | ^3.8.4 | **^5.0.8** | acompanha jspdf 4 | **MAJOR** | `pdf-exporter.ts` usa `autoTable(doc,{})` (forma funcional) — baixo |
| **postcss** (dev) | ^8.4.49 | **^8.5.26** | XSS/source-map (high) | patch — nenhum | build only |

**Breaking change REAL confirmado pelo `next build` (não só potencial):** `sharp` 0.35 mudou o export de tipos — `let metadata: sharp.OutputInfo;` em `src/server/services/upload.service.ts:69` quebrou com *"Cannot find namespace 'sharp'"*. **Correção aplicada** (mínima, compatível com 0.34 e 0.35): tipo estrutural `{ width: number; height: number }` (só esses campos são usados), sem namespace nem named import. Único ponto de impacto no código em todo o projeto. `jspdf`/`jspdf-autotable` (majors) **não** exigiram mudança — o único consumidor (`pdf-exporter.ts`) já usa a API funcional nova.

**Decisão registrada (importante):** as 3 highs residuais após os bumps estavam no `postcss` e `sharp` que o **`next` empacota internamente** (`node_modules/next/node_modules/*`), e o npm só as resolvia subindo pro **`next@16` (MAJOR)** — upgrade de framework arriscado que exigiria validação da app inteira. Em vez de forçar, usei **`overrides` do npm** (mecanismo controlado, não `--force`) para fixar `postcss@^8.5.26` e `sharp@^0.35.3` também nas cópias aninhadas → zera as highs **sem** o major do Next. `jspdf`/`jspdf-autotable` são majors necessários (não há fix na linha antiga) e o único consumidor já usa a API nova.

## 5c. RESULTADO FINAL DO CLEAN-ROOM (concluído — sem deploy)
- **`npm audit --audit-level=high` = `found 0 vulnerabilities`** (0 crit / 0 high / 0 total).
- **Lock final:** sha256 `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275`.
- **SBOM final:** 654 pacotes (653 `registry.npmjs.org` + 1 `cdn.sheetjs.com`), todos com `integrity`.
- **Build de produção:** `next build` **passou** com as deps limpas (validou next 15.5.23 / jspdf 4 / next-auth beta.32 / sharp 0.35 na prática) — após o único fix de código (sharp, acima).
- **Unit tests com as deps limpas:** **32/32 verdes**.
- **Imagem:** `casa-roxa-gestao:cleanroom-candidate` · **digest `sha256:5e8d940b1e7936213aaf02c6e1331ec4504fba50f39a99c9e7ca10730e28c435`** · 2.15 GB · criada de `git 1b012c8`.
- **Proveniência carimbada (resolve SUPPLY-03):** labels OCI `revision=1b012c8`, `created`, `br.casaroxa.lock-sha256=08bde82c…` + arquivo `/app/COMMIT` (commit+lock+build_date).
- **Análise do artefato `.next` + `node_modules`:** assinaturas **específicas** do injetor (contrato `0xE757…`, loader `CmFzeW5j`, RPCs `bsc-dataseed`/`data-seed-prebsc`) = **ZERO**. Os matches genéricos (`bnbchain`/`0x6d4ce63c`/`data:text/javascript`) caem **só** no nosso `instrumentation.js` (rastreador) + cache webpack; `ServerResponse` nos chunks = `fetchServerResponse` nativo do Next. **Nenhum injetor estático no build limpo** (consistente com injetor runtime/fileless).

> ⚠️ **`npm audit` 0 NÃO é prova de cura do EtherHiding** (é gate de CVE). A métrica de cura continua sendo **dias sem detecção do rastreador** com deps limpas + proveniência. Faxineiro/vigia permanecem.
> ⚠️ A imagem `cleanroom-candidate` é **HEAD (1b012c8) + deps limpas**, **sem** o LOTE 1. A imagem de produção (quando aprovada) será reconstruída do mesmo jeito a partir de um commit que junte **deps limpas + LOTE 1**.

## 6. Próximos passos desta trilha (a executar, ainda SEM deploy)
1. **Bump** `next`, `next-auth`/`@auth/core`, `jspdf`/`jspdf-autotable`, `sharp`, `postcss`, `nanoid` até `npm audit --audit-level=high` = **0**.
2. Reinstalar limpo, **commitar o lock novo no git** (mata SUPPLY-05) e gerar SBOM final.
3. **Build com proveniência:** `ARG GIT_COMMIT` → `LABEL org.opencontainers.image.revision` + `/app/COMMIT` (mata SUPPLY-03) → registrar **image digest**.
4. Rodar a suíte completa (`vitest` unit + integração).
5. **Analisar o artefato** (`.next` server bundle) por assinaturas (`data:text/javascript`, `atob(`, `eth_call`, `ServerResponse.prototype`) antes de considerar candidato.
6. **Não reativar CI** nem trocar a imagem de produção sem aprovação. **Métrica de cura = dias sem detecção do rastreador**, não ausência do payload na resposta (que o faxineiro mascara).
