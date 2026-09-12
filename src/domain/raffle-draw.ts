/**
 * RIFA PAGA (feat/rifa-paga) — apuração AUDITÁVEL pela Loteria Federal. Fonte única, pura, sem Prisma.
 *
 * Regra (a mesma publicada ao cliente em "Como funciona"):
 *   1. baseCandidate = os `digits` últimos dígitos do 1º prêmio da extração oficial
 *      (ex.: 1º prêmio "74147", digits=2 → "47"). "00" vira 10^digits (00 = 100 quando digits=2).
 *   2. Vencedor = o número VENDIDO igual ao baseCandidate; se esse número não foi vendido
 *      (ou cai fora do pool 1..totalNumbers), sobe pro próximo número vendido ACIMA; se passar
 *      do teto, volta ao começo (circular). Determinístico e conferível por qualquer um.
 *
 * Nada aqui escolhe ganhador: dado o resultado público da Federal + a lista de números vendidos
 * (publicada ≥24h antes), o vencedor é uma função pura — auditável e reproduzível.
 */
export class RaffleDrawError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RaffleDrawError";
  }
}

/** Passo 1: dígitos finais do 1º prêmio → candidato em 1..10^digits ("00…0" = 10^digits). */
export function federalToBaseCandidate(i: { firstPrize: string; digits: number }): number {
  const digits = i.digits;
  if (!Number.isInteger(digits) || digits < 1 || digits > 6) {
    throw new RaffleDrawError("Quantidade de dígitos inválida (use 1 a 6).");
  }
  const clean = (i.firstPrize ?? "").trim();
  if (!/^\d+$/.test(clean)) {
    throw new RaffleDrawError("Prêmio da Loteria Federal inválido (informe só os dígitos do 1º prêmio).");
  }
  if (clean.length < digits) {
    throw new RaffleDrawError(`O 1º prêmio precisa ter pelo menos ${digits} dígitos.`);
  }
  const tail = clean.slice(-digits);
  const raw = parseInt(tail, 10);
  // "00…0" representa o teto do bloco de dígitos (00 = 100 com 2 dígitos).
  return raw === 0 ? 10 ** digits : raw;
}

/**
 * Passo 2: resolve o número vendido vencedor a partir do candidato.
 * `soldNumbers` = números CONFIRMADOS (vendidos) na rifa. Circular: próximo vendido ≥ candidato,
 * senão o menor vendido (volta ao começo). Sem vendas → erro (não há o que sortear).
 */
export function resolveWinningNumber(baseCandidate: number, soldNumbers: readonly number[]): number {
  const sold = Array.from(new Set(soldNumbers)).filter((n) => Number.isInteger(n)).sort((a, b) => a - b);
  if (sold.length === 0) {
    throw new RaffleDrawError("Nenhum número vendido — não há sorteio possível.");
  }
  const above = sold.find((n) => n >= baseCandidate);
  return above !== undefined ? above : sold[0];
}

/**
 * Apuração completa: 1º prêmio da Federal + regra + números vendidos → número vencedor.
 * Retorna o candidato base (dígitos crus) e o número vendido efetivamente sorteado, pra auditoria.
 */
export function drawWinningNumber(i: {
  firstPrize: string;
  digits: number;
  totalNumbers: number;
  soldNumbers: readonly number[];
}): { baseCandidate: number; winningNumber: number } {
  if (!Number.isInteger(i.totalNumbers) || i.totalNumbers < 1) {
    throw new RaffleDrawError("Total de números inválido.");
  }
  const baseCandidate = federalToBaseCandidate({ firstPrize: i.firstPrize, digits: i.digits });
  const winningNumber = resolveWinningNumber(baseCandidate, i.soldNumbers);
  return { baseCandidate, winningNumber };
}

/** Dígitos recomendados para um pool de `totalNumbers` (100→2, 1000→3, …). Mínimo 1. */
export function recommendedDrawDigits(totalNumbers: number): number {
  if (!Number.isInteger(totalNumbers) || totalNumbers < 1) return 2;
  return Math.max(1, String(totalNumbers).length - (String(totalNumbers).match(/^10*$/) ? 1 : 0));
}
