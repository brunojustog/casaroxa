-- RIFA PAGA (feat/rifa-paga) — Fase 3c: indicação em rifa PAGA. Guarda o indicador na compra
-- (cookie ref); ao confirmar o pagamento, o indicador ganha 1 número-bônus. Aditivo (coluna nullable).
ALTER TABLE "OnlinePayment" ADD COLUMN "raffleReferrerCustomerId" TEXT;
