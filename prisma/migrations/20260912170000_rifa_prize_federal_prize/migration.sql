-- RIFA PAGA (feat/rifa-paga) — Fase 3 (modelo A de multi-prêmio): bilhete do prêmio da
-- Loteria Federal por lugar (1º lugar ← 1º prêmio, 2º lugar ← 2º prêmio, …). Aditivo.
ALTER TABLE "RafflePrize" ADD COLUMN "federalPrize" TEXT;
