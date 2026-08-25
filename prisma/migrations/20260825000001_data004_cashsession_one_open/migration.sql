-- DATA-004: garante no máximo 1 caixa ABERTA por vez (garantia atômica no banco).
-- Índice único parcial — Prisma não expressa condição no @@unique, então é SQL cru.
CREATE UNIQUE INDEX IF NOT EXISTS "ux_cashsession_one_open"
  ON "CashSession" ((status))
  WHERE status = 'ABERTA';
