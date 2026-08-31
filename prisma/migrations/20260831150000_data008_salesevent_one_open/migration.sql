-- DATA-008: garante NO MÁXIMO 1 SalesEvent OPEN por vez (garantia atômica no banco).
-- Invariante = AT MOST ONE OPEN (0 OPEN é válido). Índice único parcial — o Prisma
-- não expressa condição no @@unique, então é SQL cru. Precedente no repo:
-- DATA-004 (ux_cashsession_one_open), DATA-009 (partial EARN + preflight).

-- Preflight 1: estado ruim pré-existente (>1 OPEN) falha ALTO. A migration NÃO
-- escolhe silenciosamente qual evento permanece aberto — isso é decisão operacional.
DO $$
DECLARE open_count integer;
BEGIN
  SELECT count(*) INTO open_count FROM "SalesEvent" WHERE "status" = 'OPEN';
  IF open_count > 1 THEN
    RAISE EXCEPTION 'DATA-008 preflight: % SalesEvent com status OPEN (>1). Feche os excedentes pelo fluxo administrativo antes de aplicar o indice unico. A migration nao escolhe qual permanece aberto.', open_count;
  END IF;
END $$;

-- Preflight 2: objeto homonimo pre-existente falha ALTO (nao mascara shape divergente
-- com IF NOT EXISTS). A linhagem de migrations garante inexistencia; se houver colisao,
-- pare e verifique o shape manualmente.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ux_salesevent_one_open') THEN
    RAISE EXCEPTION 'DATA-008 preflight: ja existe objeto "ux_salesevent_one_open". Verifique o shape antes de prosseguir.';
  END IF;
END $$;

-- Indice unico parcial: no maximo uma linha com status='OPEN'. DRAFT/CLOSED/CANCELLED
-- ficam livres (varias linhas permitidas). SEM "IF NOT EXISTS": qualquer homonimo
-- inesperado deve falhar alto (ja barrado pelo preflight 2).
CREATE UNIQUE INDEX "ux_salesevent_one_open"
  ON "SalesEvent" ("status")
  WHERE "status" = 'OPEN';
