-- UX-RC1 Slice 0.1 · P3 — intenção de cupom na encomenda agendada.
--
-- ADITIVA e NULLABLE: linhas históricas ficam NULL (nenhum backfill — a intenção
-- de cupom das encomendas antigas não é inferível de notes/totais sem inventar fato).
-- Sem FK de propósito: o cupom é resolvido POR CÓDIGO na aprovação
-- (applyCouponInTransaction / DATA-005), onde os fatos vão para a Sale.
-- Rollback: coluna inerte para o runtime anterior (que simplesmente a ignora).
ALTER TABLE "OrderRequest" ADD COLUMN "requestedCouponCode" TEXT;
