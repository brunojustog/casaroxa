-- PAY-09 — capability de acesso guest a um recurso (Sale/OrderRequest).
-- Aditiva: cria a tabela + enum. NÃO altera recursos existentes.
-- Backfill: ver doc 34 — recursos legados NÃO ganham acesso automático; o dono
-- prova posse (sessão OTP) e emite a capability via /capability/claim.

CREATE TYPE "GuestCapabilityResourceType" AS ENUM ('SALE', 'ORDER_REQUEST');

CREATE TABLE "GuestCapability" (
    "id"           TEXT NOT NULL,
    "resourceType" "GuestCapabilityResourceType" NOT NULL,
    "resourceId"   TEXT NOT NULL,
    "tokenHash"    TEXT NOT NULL,
    "scope"        TEXT NOT NULL DEFAULT 'full',
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt"    TIMESTAMP(3),
    "revokedAt"    TIMESTAMP(3),
    "lastUsedAt"   TIMESTAMP(3),
    CONSTRAINT "GuestCapability_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GuestCapability_tokenHash_key" ON "GuestCapability"("tokenHash");
CREATE INDEX "GuestCapability_resourceType_resourceId_idx" ON "GuestCapability"("resourceType", "resourceId");
