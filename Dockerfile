# syntax=docker/dockerfile:1
# One Next.js server: the site and the API. Dokploy runs it as a Swarm service next to a Postgres
# database and updates it start-first, so the new version is serving before the old one stops
# (docs/DOKPLOY.md).
FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM dependencies AS build
COPY . .
# A new id per build: a browser still on the previous version reloads on its next navigation instead
# of mixing old and new code. Pass the commit as DEPLOYMENT_ID if you like; the build time is the fallback.
ARG DEPLOYMENT_ID
ENV NEXT_TELEMETRY_DISABLED=1
RUN NEXT_DEPLOYMENT_ID="${DEPLOYMENT_ID:-$(date +%s)}" npm run build \
 && rm -rf .next/cache \
 && mv .next/static static-build

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS app
WORKDIR /app
# DATABASE_REQUIRED: never fall back to the embedded development database, whose data an update would wipe.
ENV NODE_ENV=production PORT=3000 NEXT_TELEMETRY_DISABLED=1 DATABASE_REQUIRED=true
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json next.config.ts tsconfig.json ./
COPY --chown=node:node public ./public
COPY --chown=node:node deploy ./deploy
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/static-build ./static-build
# .next/static is filled at start (deploy/publish-static.mjs); a Dokploy volume there keeps earlier builds' files.
RUN mkdir -p .next/static && chown node:node .next/static
USER node
EXPOSE 3000
# Healthy means the server answers and can reach Postgres.
HEALTHCHECK --interval=5s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["sh", "deploy/start.sh"]
