# 00 — Resumo Executivo (BASELINE DE DESCOBERTA)

> **Estado:** fase de DESCOBERTA concluída para **Segurança** e **Integridade de Dados/Concorrência** (4 investigadores, ~30 findings com evidência `arquivo:linha`). **Nenhum código de produção foi alterado.** Fases pendentes: Performance, UX, UI, Observabilidade, Infra/Docker, Backup, e a **forense profunda do injetor EtherHiding**.

## Notas de saúde (0–10) — preliminares, baseadas em evidência
| Dimensão | Nota | Justificativa (resumo) |
|---|---|---|
| **Segurança** | **5** | Fundamentos bons (RBAC em 2 camadas sem furo de escalonamento, preço nunca confiável do cliente, sem dados de cartão persistidos, segredos fora do git). MAS: login sem rate-limit, sessão irrevogável por 30d, webhook fail-open em misconfig, IDOR de escrita (CPF), IA com tools destrutivas sem ADMIN + prompt injection. E o **vírus EtherHiding com raiz não identificada** (P0-candidato) puxa a nota pra baixo. |
| **Integridade de dados** | **4** | Dinheiro modelado certo (Decimal). MAS falha **sistêmica de concorrência**: "ler→checar→escrever" sem lock/guarda → duplicação sob duplo-clique/retry (estoque 2×, 2 vendas/encomenda, cupom único 2×, pontos 2×). E **pedido pago online não baixa estoque nem dá fidelidade** (DATA-007). |
| **Confiabilidade** | **4** | Sem rate-limit, sem guardas de idempotência, sem staging, superfícies de DoS (card-testing, WhatsApp-bombing, custo de IA). |
| **Correção funcional** | **6** | Happy-path funciona; mas DATA-007 é bug funcional real (divergência online × balcão) e vários caminhos concorrentes produzem estado incorreto. |
| **Performance** | *n/a* | Não avaliado ainda (fase pendente). Sinais iniciais: saldo de estoque calculado em JS carregando todos os movimentos (DATA-012). |
| **UX / UI / Acessibilidade** | *n/a* | Não avaliado ainda (fases pendentes). |
| **Observabilidade** | *n/a* | Não avaliado ainda. |
| **Manutenibilidade** | **6** | Boa separação em camadas + Zod compartilhado; mas 2 caminhos de IA independentes, 2 caminhos de "concluir venda", e cobertura de testes a mapear. |

*Notas serão revisadas ao fim de cada fase e após a remediação. Não são chutes — cada uma tem findings de suporte.*

## Top 10 riscos (agora)
| # | ID | Problema | Risco |
|---|---|---|---|
| 1 | SUPPLY-01/05 | Vírus EtherHiding (raiz não identificada) + **lock envenenado commitado no git** ≠ lock do build | Cliente servido malware; reinfecção por data; CI congelado |
| 2 | DATA-007 | Pedido pago online não baixa estoque nem dá fidelidade | Estoque superestimado sistemático + regra inconsistente |
| 3 | DATA-001/002/003 | Duplo-clique duplica venda/estoque/compra/encomenda | Integridade financeira e de estoque |
| 4 | SUPPLY-04 | 13 CVEs conhecidas nas deps (4 críticas: next/next-auth/@auth/core/jspdf) | Superfície de auth/DoS/ReDoS |
| 5 | AI-01 + AI-02 | IA: tools destrutivas sem ADMIN + confirmação só no LLM | Cancelar venda / desovar estoque por injeção |
| 6 | AUTH-01 | Login sem rate-limit | Brute force / credential stuffing no painel |
| 7 | PAY-02 | Sem rate-limit → card-testing, WhatsApp-bombing | Fraude de cartão + custo/reputação |
| 8 | AUTH-02 | Sessão irrevogável 30d | Não dá pra cortar acesso de ex-funcionário |
| 9 | DATA-005 | Cupom de uso único aplicável 2× (concorrência) | Perda financeira em cupons de fidelidade |
| 10 | PAY-03 | IDOR: sobrescreve CPF/cadastro Asaas de cliente alheio | Corrupção de dado fiscal de terceiros |

> **PAY-01 saiu do top-10 (rebaixado P1→P2):** verificado em prod que `ASAAS_WEBHOOK_TOKEN` está **presente** — o webhook não está fail-open hoje (fica como dívida defensiva de fail-closed). **DATA-015 mitigado:** container roda `TZ=America/Sao_Paulo`.

## O que está comprovadamente OK (importante)
Preço reconstruído no servidor (sem manipulação) · escalonamento OPERADOR→ADMIN bloqueado · webhook idempotente p/ duplicata sequencial · cartão nunca persistido · segredos fora do git · atendente WhatsApp sem tools · `decimal.js` respeitado.

## Recomendação de sequência
1. **Fase 0 — EtherHiding** (P0): clean-room rebuild com SBOM + versões fixadas conhecidas + CSP restritiva; usar a isca (rastreador) pra pegar o injetor. É o item nº 1.
2. **P1 de dados** (guardas condicionais de transição + índices únicos parciais + idempotência do webhook + unificar conclusão online) — corrige a duplicação e o estoque.
3. **P1 de segurança** (rate-limit login/pagamentos, webhook fail-closed, IA tools ADMIN + confirm-token).
4. **P2/P3** conforme capacidade.
5. **Pré-requisito transversal:** provisionar **staging** (ENV-01) para validar correções por teste sem tocar produção.

> **Nota metodológica:** a remediação só deve começar após este baseline, em lotes pequenos, cada correção com teste de regressão. Vários findings de dados/pagamento **precisam de staging** para validação dinâmica antes de irem a produção.
