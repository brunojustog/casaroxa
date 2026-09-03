-- UX FASE E — taxonomia comercial (schema 56 -> 57). ADITIVA.
-- 1) Nova família estrutural CASA_CHURRASCO (panelas/ferro/facas/utensílios/acessórios
--    de churrasco) — valor de enum, NÃO por nome. Só adiciona o valor; a reclassificação
--    de produtos (EMPORIO -> CASA_CHURRASCO por ID explícito) é passo de DADOS separado
--    (não vai na migration: IDs são específicos de prod; ver doc 107).
-- 2) Product.subcategory (texto livre, nullable) — agrupa a vitrine dentro da família.

-- AlterEnum
ALTER TYPE "ProductCategory" ADD VALUE 'CASA_CHURRASCO';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "subcategory" TEXT;
