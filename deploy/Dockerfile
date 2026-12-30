# syntax=docker/dockerfile:1
# One image for admin, api, worker, courier and monitor; small ones for the guards and backups.
# Build context: the folder the auto-deploy fills (see deploy/README.md).
ARG NODE_IMAGE=node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
ARG ALPINE_IMAGE=alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
ARG POSTGRES_IMAGE=postgres:18-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc

FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/core/package.json packages/core/
COPY apps/admin/package.json apps/admin/
COPY apps/api/package.json apps/api/
COPY apps/courier/package.json apps/courier/
COPY apps/monitor/package.json apps/monitor/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

# Install scripts are off in .npmrc.
FROM manifests AS deps
RUN npm ci --omit=dev --no-audit --no-fund -w @mailbridge/admin -w @mailbridge/api -w @mailbridge/courier -w @mailbridge/monitor -w @mailbridge/worker && npm cache clean --force

# The auto-deploy runs this one first, without a network.
FROM manifests AS test
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY packages packages
COPY apps apps
CMD ["sh", "-c", "npm run typecheck && npm run test:unit"]

FROM ${ALPINE_IMAGE} AS guard
RUN apk add --no-cache nftables
COPY --chmod=555 guard/guard.sh /guard.sh
HEALTHCHECK --interval=30s --timeout=3s --start-period=2s --start-interval=1s CMD nft list chain inet guard out | grep -q 'policy drop'
CMD ["/guard.sh"]

FROM ${POSTGRES_IMAGE} AS backup
COPY --chmod=555 backup/backup.sh /backup.sh
ENTRYPOINT []
CMD ["/backup.sh"]

FROM ${NODE_IMAGE} AS app
ENV NODE_ENV=production
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn*
WORKDIR /app
COPY --from=deps /app ./
COPY packages/core packages/core
COPY apps/admin apps/admin
COPY apps/api/src apps/api/src
COPY apps/courier/src apps/courier/src
COPY apps/monitor/src apps/monitor/src
COPY apps/worker/src apps/worker/src
USER 1000:1000
CMD ["node", "--version"]
