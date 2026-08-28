-- DATA-009 — invariant de banco: cada Sale produz no máximo 1 LoyaltyTransaction EARN.
--
-- Defesa em profundidade: a unicidade do EARN por Sale era garantida só na aplicação
-- (applyEarnForSale: findFirst→create), vulnerável a corrida (READ COMMITTED) e a INSERT
-- direto. Este índice único parcial + CHECK representam o invariant fisicamente.
--
-- Preflight: aborta com mensagem DATA-009 clara se houver duplicata/inconsistência.
-- NÃO apaga/mescla dados. Recon de prod (2026-08-28) = 0 violações; a migration falha
-- com segurança se isso mudar antes do deploy.

DO $$
DECLARE
  dup_sales int;
  earn_sem_sale int;
BEGIN
  -- Sales com >1 EARN (violariam o índice único parcial).
  SELECT count(*) INTO dup_sales FROM (
    SELECT "saleId"
    FROM "LoyaltyTransaction"
    WHERE "type" = 'EARN' AND "saleId" IS NOT NULL
    GROUP BY "saleId"
    HAVING count(*) > 1
  ) d;
  IF dup_sales > 0 THEN
    RAISE EXCEPTION 'DATA-009: % venda(s) com mais de um LoyaltyTransaction EARN. Resolva as duplicatas manualmente antes de aplicar o índice único (nenhum dado foi apagado).', dup_sales;
  END IF;

  -- EARN sem saleId (violariam o CHECK — o único produtor sempre associa a Sale).
  SELECT count(*) INTO earn_sem_sale FROM "LoyaltyTransaction" WHERE "type" = 'EARN' AND "saleId" IS NULL;
  IF earn_sem_sale > 0 THEN
    RAISE EXCEPTION 'DATA-009: % LoyaltyTransaction EARN sem saleId — inconsistente com o invariant (EARN exige Sale). Resolva manualmente.', earn_sem_sale;
  END IF;
END $$;

-- Invariant 1: no máximo 1 EARN por Sale.
CREATE UNIQUE INDEX "ux_loyalty_earn_one_per_sale"
  ON "LoyaltyTransaction" ("saleId")
  WHERE "type" = 'EARN' AND "saleId" IS NOT NULL;

-- Invariant 2: todo EARN tem Sale (CHECK aprovado — único produtor applyEarnForSale
-- sempre seta saleId; REDEEM/ADJUST usam saleId NULL e não são afetados).
ALTER TABLE "LoyaltyTransaction"
  ADD CONSTRAINT "loyalty_earn_requires_sale"
  CHECK ("type" <> 'EARN' OR "saleId" IS NOT NULL);
