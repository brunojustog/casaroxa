# PAY-09 — Guest resource capability authorization (staging)

**Data:** 2026-08-27 · **Escopo:** corrigir a autorização de guest baseada em
conhecimento do id. Somente staging. Sem deploy, sem RC.

Regra central: **`resourceId` NUNCA autoriza**. Guest só acessa/age mediante uma
**capability válida**. Política: `dono autenticado legítimo OU capability válida`.
Não existe ramo onde `actingCustomerId === null` (guest sem capability) autorize.

---

## A. Arquitetura de autorização guest — antes × depois

**Antes:** o gate de posse (PAY-03/04) só disparava com sessão autenticada
(`if (customerId && actingCustomerId && actingCustomerId !== dono) throw`). Guest
(`actingCustomerId = null`) passava; vários endpoints de leitura não tinham gate.
Quem tivesse o id lia/agia sobre o recurso alheio.

**Depois:** política CENTRAL em `src/server/services/guest-access.service.ts`
(`requireSaleAccess` / `requireOrderRequestAccess`), aplicada em TODOS os 8
endpoints ANTES de qualquer leitura sensível ou efeito (Asaas):

```
authorize(req, resourceType, resourceId, ownerCustomerId):
  (a) dono autenticado legítimo (getAuthedCustomer == dono)      → concede
  (b) capability válida apresentada (verifyCapability)           → concede
  (c) senão → rate-limit por IP + NEGA (404 indistinguível/429)
```

Não há duplicação de regra: os 8 endpoints chamam os dois helpers. Falha de
autorização é **indistinguível de recurso inexistente** (mesmo 404). A minimização
de PII do PAY-04 é mantida mesmo com acesso concedido.

## B. Endpoints fechados

| endpoint | método | gate |
|---|---|---|
| `/api/public/sale/[id]` | GET | `requireSaleAccess` |
| `/api/public/reorder/[saleId]` | GET | `requireSaleAccess` |
| `/api/public/payments/[saleId]/status` | GET | `requireSaleAccess` |
| `/api/public/payments/by-id/[paymentId]/status` | GET | resolve pagamento→recurso, depois `requireSaleAccess`/`requireOrderRequestAccess` |
| `/api/public/order-request/[id]/payment-status` | GET | `requireOrderRequestAccess` |
| `/api/public/payments/initiate` | POST | `requireSaleAccess` **antes** do Asaas |
| `/api/public/order-request/[id]/pay` | POST | `requireOrderRequestAccess` **antes** do Asaas |
| `/api/public/payments/pay-card` | POST | `requireSaleAccess` **antes** do Asaas (mantém o cap PAY-02 por IP+saleId) |

## C. Modelo/schema de capability

Tabela `GuestCapability` (escolha: **tabela**, não coluna — precisamos de
expiração, revogação e futuro escopo; e potencialmente >1 capability por recurso):

```
GuestCapability {
  id, resourceType (SALE|ORDER_REQUEST), resourceId,
  tokenHash  (SHA-256 hex, @unique),   // NUNCA o token em claro
  scope (default "full"),
  createdAt, expiresAt?, revokedAt?, lastUsedAt?
  @@index([resourceType, resourceId])
}
```

Validade = `revokedAt == null && (expiresAt == null || expiresAt > now)` **e**
binding `resourceType+resourceId` casando com o recurso pedido.

## D. Emissão e armazenamento

`capability.service.ts`:
- `issueCapability(db, resourceType, resourceId)` — token = `randomBytes(32)`
  (**256 bits**, CSPRNG) em base64url; persiste **apenas** `sha256(token)`.
  Retorna o token em claro SÓ neste retorno; nunca é logado nem re-persistido.
- `verifyCapability(rt, rid, token)` — lookup por `hashToken(token)` (índice
  único), confere binding + revogação + expiração. Token de 256 bits → sem oráculo
  de timing útil.
- `revokeCapabilitiesForResource(rt, rid)` — revogação em massa (cancelamento/fraude).

**Emissão atômica** com o recurso: `createPublicOrder` (Sale) e
`createPublicOrderRequest` (OrderRequest) emitem a capability **dentro da mesma
transação** e devolvem o token ao route, que o entrega ao dono via cookie.

## E. Transporte / browser binding

- **Nunca** a querystring como mecanismo permanente. Token viaja em **cookie
  httpOnly** (`crc_<resourceId>`), `Secure` em produção, `SameSite=Lax`, `path=/`
  (`capability-cookie.service.ts`). Setado na resposta do checkout (mesmo browser)
  — o token **não** volta no JSON (evita leak/log).
- Para **API**, aceita `Authorization: Bearer <token>`.
- **Link de bootstrap** (cross-device): `GET /api/public/capability/bootstrap?rt&rid&t`
  trata o token como bearer secret, **troca por cookie** e **redireciona para a URL
  limpa** (sem `?t=`), com `Referrer-Policy: no-referrer` — o segredo não continua
  em URLs subsequentes/Referer/histórico.

## F. Fluxo legado / bootstrap

- **NÃO** existe endpoint `saleId → token` (recriaria a vulnerabilidade). **NÃO** há
  fallback "saleId sozinho → leitura".
- Recurso legado (sem capability): o dono **prova posse** e então emite a
  capability via `POST /api/public/capability/claim { resourceType, resourceId }`,
  que exige **sessão de cliente legítima** (derivada de OTP no WhatsApp) que **é o
  dono** do recurso. Não-dono/sem-sessão → 404 indistinguível.
- Recurso legado que **não puder** provar posse (ex.: sem `customerId`): acesso
  guest negado; exige novo fluxo de verificação (OTP → sessão).

## G. Testes (`tests/security/pay-09-guest-idor.test.ts`, 25 verdes)

Handlers reais; Asaas + cookie mockados; capability/guest-access reais (Postgres).
Cobre os 18 cenários exigidos: (1) resourceId sozinho → negado; (2) token errado →
negado; (3) capability de A em B → negado; (4) adulterada → negado; (5) expirada →
negado; (6) revogada → negado; (7) dono autenticado → funciona; (8) autenticado
não-dono → negado; (9) guest com capability (Bearer **e** Cookie) → permitido;
(10) initiation sem capability → **0 chamadas Asaas**; (11) status sem capability →
negado; (12) reorder sem capability → negado; (13) legacy saleId sozinho → negado;
(14) legacy após prova de posse (sessão do dono) → claim emite capability (+ claim
sem sessão / não-dono → negado); (15) token nunca persistido em claro (só hash);
(16) resposta autorizada não devolve a capability; (17) 2 initiate concorrentes com
a mesma capability → sem cobrança duplicada (1 OnlinePayment, 0 Asaas novo);
(18) burst de tokens inválidos → 429 no IP do atacante, dono **não** bloqueado.
Ajustes: `pay-04-idor-read` (guest agora exige capability), `acting-customer-server-side`
(negação 404 central), `pay-02-rate-limit` (card-testing com capability válida).

**Gates:** tsc 0 · lint 0 · **security 134 verdes + 1 skip (oráculo AI-05)** ·
integração 10 · unit 32.

## H. Migration + backfill

Migration **aditiva** `20260827180000_pay09_guest_capability` (enum + tabela +
índices; não toca recursos existentes).

**Pergunta obrigatória — como usuários de recursos antigos obtêm a capability?**
O "backfill do hash" **não** resolve: emitir um hash não entrega o token ao cliente,
e emitir o token e colocá-lo num link recriaria o vetor. Resposta adotada:
- Recursos **novos** (pós-deploy) recebem capability na criação (cookie/bootstrap).
- Recursos **legados** **não** ganham acesso guest automático. O dono recupera
  acesso **provando posse** (login por OTP no WhatsApp → sessão de cliente) e então:
  (a) já acessa como **dono autenticado** (sem capability), ou (b) emite uma
  capability via `/capability/claim` para um cookie/link. Sem prova de posse, acesso
  guest ao legado é **negado** (comportamento seguro por padrão).
- **Não** há migration que gere tokens-em-claro nem endpoint que troque id por token.

## I. Riscos residuais

- **Token em cookie/link** ainda pode vazar por dispositivo comprometido, print ou
  encaminhamento — mas agora é **revogável** (`revokeCapabilitiesForResource`),
  **expira** e é **escopável**; o bootstrap limpa a URL e seta `Referrer-Policy`.
- **pay-card** com capability válida ainda dispara cobrança usando PII da vítima no
  gateway se um atacante obtiver o link — a capability resolve "estranho aleatório
  com o id", não "quem recebeu o link do dono"; considerar exigir fator adicional do
  dono para escrita sensível. Mitigado hoje pelo cap PAY-02 (IP+saleId).
- **Integração de front-end** (setar cookie no checkout de fato, link de bootstrap
  no trackingUrl do WhatsApp, página de sucesso) é o passo de wiring de UI restante
  — o núcleo de autorização/emissão/bootstrap/claim está implementado e testado no
  nível de API. Sem isso, o dono continua acessando por sessão (OTP) e por claim.
- **Legado sem `customerId`** (venda guest antiga sem cliente) não tem como provar
  posse por sessão → acesso guest permanece negado (trade-off de segurança aceito).
- Rate-limit de tentativas inválidas é **por IP** (não por recurso) — evita DoS do
  recurso da vítima; um atacante distribuído (muitos IPs) não é barrado por aqui,
  mas a não-enumerabilidade do id + token de 256 bits tornam a adivinhação inviável.

---

**Sem deploy. Sem RC.** Aguardando ordem para preparar o RC do PAY-09.
