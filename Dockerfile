# --- deps ---
FROM node:20-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm ci

# --- builder ---
FROM node:20-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ARG DATABASE_URL="postgresql://placeholder:placeholder@placeholder:5432/placeholder"
ARG AUTH_SECRET="placeholder-replaced-at-runtime"
RUN npx prisma generate
RUN npm run build

# --- runner ---
FROM node:20-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl ca-certificates netcat-openbsd \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# --- PROVENIÊNCIA (SUPPLY-03): carimba commit, lock e data do build ---
ARG GIT_COMMIT="unknown"
# Em ENV tambem, nao so no LABEL/arquivo: o runtime precisa dizer ao navegador QUAL versao
# esta servindo. Sem isso, uma tela aberta desde antes do deploy segue mandando acoes da
# versao antiga e o servidor responde "acao nao encontrada" — foi o erro da cozinha em
# 04/10, duas horas depois do deploy.
ENV GIT_COMMIT=${GIT_COMMIT}
ARG LOCK_SHA="unknown"
ARG BUILD_DATE="unknown"
LABEL org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.title="casa-roxa-gestao" \
      br.casaroxa.lock-sha256="${LOCK_SHA}"
RUN printf 'commit=%s\nlock_sha256=%s\nbuild_date=%s\n' \
      "${GIT_COMMIT}" "${LOCK_SHA}" "${BUILD_DATE}" > /app/COMMIT

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts

RUN mkdir -p /app/public/menu/uploads && \
    chown nextjs:nodejs /app/public/menu/uploads && \
    chmod +x /app/scripts/docker-entrypoint.sh

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

ENTRYPOINT ["/bin/sh", "/app/scripts/docker-entrypoint.sh"]
