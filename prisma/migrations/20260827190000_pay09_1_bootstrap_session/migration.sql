-- PAY-09.1 — sessão guest única (1 cookie → N capabilities) + bootstrap tokens.
-- Aditiva: cria tabelas GuestSession e GuestBootstrapToken e adiciona
-- GuestCapability.guestSessionId (FK opcional). NÃO altera dados existentes.

CREATE TABLE "GuestSession" (
    "id"        TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "GuestSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GuestSession_tokenHash_key" ON "GuestSession"("tokenHash");

ALTER TABLE "GuestCapability" ADD COLUMN "guestSessionId" TEXT;
CREATE INDEX "GuestCapability_guestSessionId_resourceType_resourceId_idx" ON "GuestCapability"("guestSessionId", "resourceType", "resourceId");
ALTER TABLE "GuestCapability" ADD CONSTRAINT "GuestCapability_guestSessionId_fkey"
    FOREIGN KEY ("guestSessionId") REFERENCES "GuestSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "GuestBootstrapToken" (
    "id"           TEXT NOT NULL,
    "tokenHash"    TEXT NOT NULL,
    "resourceType" "GuestCapabilityResourceType" NOT NULL,
    "resourceId"   TEXT NOT NULL,
    "scope"        TEXT NOT NULL DEFAULT 'full',
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt"    TIMESTAMP(3) NOT NULL,
    "consumedAt"   TIMESTAMP(3),
    CONSTRAINT "GuestBootstrapToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GuestBootstrapToken_tokenHash_key" ON "GuestBootstrapToken"("tokenHash");
CREATE INDEX "GuestBootstrapToken_resourceType_resourceId_idx" ON "GuestBootstrapToken"("resourceType", "resourceId");
