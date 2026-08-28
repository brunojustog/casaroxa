-- OPS/DATA-MIGRATION-01 — migration reparadora (aditiva, idempotente, validada).
--
-- Objetivo: reconciliar a lineage de migrations com objetos que foram para
-- PRODUÇÃO via `prisma db push` (sem migration de criação): as tabelas do módulo
-- de caixa (CashSession/CashMovement + enums), de acréscimos de combo (ComboAddon)
-- e as 6 colunas de atribuição click-to-WhatsApp em WaConversation.
--
-- Sem esta migration, um banco VAZIO não reconstrói só com `migrate deploy`:
-- 20260825000001_data004_cashsession_one_open indexa CashSession, que nenhuma
-- migration cria -> P3018 / 42P01. Esta migration fica ANTES do DATA-004 e cria
-- os objetos-lacuna. Em produção (onde tudo já existe) é semanticamente NO-OP.
--
-- Contrato de segurança:
--   * cria o objeto se estiver AUSENTE;
--   * se já EXISTIR, VALIDA a estrutura esperada e FALHA claramente se incompatível
--     (nunca aceita shape errado em silêncio);
--   * nenhum DDL destrutivo; nenhum DROP; nenhum db push.
-- Roda dentro da transação de migração do Prisma (sem CONCURRENTLY) -> atômica.

-- =====================================================================
-- 1) ENUMS  (CashSessionStatus, CashMovementType)
-- =====================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'CashSessionStatus'
  ) THEN
    CREATE TYPE public."CashSessionStatus" AS ENUM ('ABERTA', 'FECHADA');
  ELSIF NOT (
    ARRAY['ABERTA','FECHADA'] <@ (
      SELECT array_agg(e.enumlabel::text)
      FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typname = 'CashSessionStatus'
    )
  ) THEN
    RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: enum CashSessionStatus existe com labels incompatíveis (esperado superset de ABERTA,FECHADA)';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'CashMovementType'
  ) THEN
    CREATE TYPE public."CashMovementType" AS ENUM ('SANGRIA', 'SUPRIMENTO');
  ELSIF NOT (
    ARRAY['SANGRIA','SUPRIMENTO'] <@ (
      SELECT array_agg(e.enumlabel::text)
      FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typname = 'CashMovementType'
    )
  ) THEN
    RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: enum CashMovementType existe com labels incompatíveis (esperado superset de SANGRIA,SUPRIMENTO)';
  END IF;
END $$;

-- =====================================================================
-- 2) TABELA CashSession
-- =====================================================================
DO $$
DECLARE r record; actual text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'CashSession'
  ) THEN
    CREATE TABLE public."CashSession" (
      id text NOT NULL,
      status public."CashSessionStatus" DEFAULT 'ABERTA'::public."CashSessionStatus" NOT NULL,
      "openingFloat" numeric(12,2) NOT NULL,
      "openedById" text NOT NULL,
      "closedById" text,
      "openedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "closedAt" timestamp(3) without time zone,
      "cashSales" numeric(14,2),
      "expectedCash" numeric(14,2),
      "countedCash" numeric(14,2),
      difference numeric(14,2),
      notes text
    );
  ELSE
    FOR r IN SELECT * FROM (VALUES
      ('id','text'), ('status','USER-DEFINED'), ('openingFloat','numeric'),
      ('openedById','text'), ('closedById','text'), ('openedAt','timestamp without time zone'),
      ('closedAt','timestamp without time zone'), ('cashSales','numeric'),
      ('expectedCash','numeric'), ('countedCash','numeric'), ('difference','numeric'), ('notes','text')
    ) AS x(col, typ) LOOP
      SELECT data_type INTO actual FROM information_schema.columns
        WHERE table_schema='public' AND table_name='CashSession' AND column_name=r.col;
      IF actual IS NULL THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: CashSession.% ausente (estrutura incompatível)', r.col;
      ELSIF actual <> r.typ THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: CashSession.% tipo % <> esperado %', r.col, actual, r.typ;
      END IF;
    END LOOP;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashSession_pkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashSession" ADD CONSTRAINT "CashSession_pkey" PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashSession_openedById_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashSession" ADD CONSTRAINT "CashSession_openedById_fkey"
      FOREIGN KEY ("openedById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashSession_closedById_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashSession" ADD CONSTRAINT "CashSession_closedById_fkey"
      FOREIGN KEY ("closedById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "CashSession_status_openedAt_idx" ON public."CashSession" USING btree (status, "openedAt");

-- =====================================================================
-- 3) TABELA CashMovement  (FK -> CashSession, criada acima)
-- =====================================================================
DO $$
DECLARE r record; actual text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'CashMovement'
  ) THEN
    CREATE TABLE public."CashMovement" (
      id text NOT NULL,
      "sessionId" text NOT NULL,
      type public."CashMovementType" NOT NULL,
      amount numeric(12,2) NOT NULL,
      reason text NOT NULL,
      "createdById" text,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  ELSE
    FOR r IN SELECT * FROM (VALUES
      ('id','text'), ('sessionId','text'), ('type','USER-DEFINED'), ('amount','numeric'),
      ('reason','text'), ('createdById','text'), ('createdAt','timestamp without time zone')
    ) AS x(col, typ) LOOP
      SELECT data_type INTO actual FROM information_schema.columns
        WHERE table_schema='public' AND table_name='CashMovement' AND column_name=r.col;
      IF actual IS NULL THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: CashMovement.% ausente (estrutura incompatível)', r.col;
      ELSIF actual <> r.typ THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: CashMovement.% tipo % <> esperado %', r.col, actual, r.typ;
      END IF;
    END LOOP;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashMovement_pkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashMovement" ADD CONSTRAINT "CashMovement_pkey" PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashMovement_sessionId_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashMovement" ADD CONSTRAINT "CashMovement_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES public."CashSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='CashMovement_createdById_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."CashMovement" ADD CONSTRAINT "CashMovement_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "CashMovement_sessionId_idx" ON public."CashMovement" USING btree ("sessionId");

-- =====================================================================
-- 4) TABELA ComboAddon  (FK -> Combo, Product; ambas em 0_init)
-- =====================================================================
DO $$
DECLARE r record; actual text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'ComboAddon'
  ) THEN
    CREATE TABLE public."ComboAddon" (
      id text NOT NULL,
      "comboId" text NOT NULL,
      name text NOT NULL,
      "priceDelta" numeric(12,2) NOT NULL,
      "productId" text,
      quantity numeric(12,4) DEFAULT 1 NOT NULL,
      "maxQty" integer DEFAULT 5 NOT NULL,
      active boolean DEFAULT true NOT NULL,
      "sortOrder" integer DEFAULT 0 NOT NULL,
      "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      "updatedAt" timestamp(3) without time zone NOT NULL
    );
  ELSE
    FOR r IN SELECT * FROM (VALUES
      ('id','text'), ('comboId','text'), ('name','text'), ('priceDelta','numeric'),
      ('productId','text'), ('quantity','numeric'), ('maxQty','integer'),
      ('active','boolean'), ('sortOrder','integer'), ('createdAt','timestamp without time zone'),
      ('updatedAt','timestamp without time zone')
    ) AS x(col, typ) LOOP
      SELECT data_type INTO actual FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ComboAddon' AND column_name=r.col;
      IF actual IS NULL THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: ComboAddon.% ausente (estrutura incompatível)', r.col;
      ELSIF actual <> r.typ THEN
        RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: ComboAddon.% tipo % <> esperado %', r.col, actual, r.typ;
      END IF;
    END LOOP;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ComboAddon_pkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."ComboAddon" ADD CONSTRAINT "ComboAddon_pkey" PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ComboAddon_comboId_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."ComboAddon" ADD CONSTRAINT "ComboAddon_comboId_fkey"
      FOREIGN KEY ("comboId") REFERENCES public."Combo"(id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ComboAddon_productId_fkey' AND connamespace='public'::regnamespace) THEN
    ALTER TABLE public."ComboAddon" ADD CONSTRAINT "ComboAddon_productId_fkey"
      FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ComboAddon_comboId_active_idx" ON public."ComboAddon" USING btree ("comboId", active);

-- =====================================================================
-- 5) COLUNAS de WaConversation (atribuição click-to-WhatsApp) — todas text nullable
-- =====================================================================
DO $$
DECLARE col text; actual text;
BEGIN
  FOREACH col IN ARRAY ARRAY['ctwaClid','origin','originAdId','originAdTitle','originAdUrl','originApp'] LOOP
    SELECT data_type INTO actual FROM information_schema.columns
      WHERE table_schema='public' AND table_name='WaConversation' AND column_name=col;
    IF actual IS NULL THEN
      EXECUTE format('ALTER TABLE public."WaConversation" ADD COLUMN %I text', col);
    ELSIF actual <> 'text' THEN
      RAISE EXCEPTION 'OPS/DATA-MIGRATION-01: WaConversation.% existe com tipo % (esperado text)', col, actual;
    END IF;
  END LOOP;
END $$;
