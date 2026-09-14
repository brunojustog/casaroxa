-- Monte seu Combo: preço de tabela por item quando o cobrado tem desconto de combo.
-- Aditiva e nullable: linhas existentes ficam NULL (= sem desconto). Runtime antigo ignora a coluna.
ALTER TABLE "OrderRequestItem" ADD COLUMN "listPriceSnapshot" DECIMAL(12,2);
