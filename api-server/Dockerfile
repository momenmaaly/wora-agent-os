# Build context: repository root (`.`) so `shared/types` is available
FROM node:24-alpine AS builder
WORKDIR /workspace

COPY shared ./shared
COPY api-server/package*.json ./api-server/

WORKDIR /workspace/api-server
RUN npm ci

COPY api-server/ ./
RUN npm run typecheck && npm run build && npm prune --omit=dev

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Docker CLI talks only to the dedicated runtime daemon; the host socket is
# never mounted into this container. git is required by marketplace sync.
RUN apk add --no-cache docker-cli git util-linux ca-certificates patch

COPY --from=builder --chown=node:node /workspace/api-server/dist ./dist
COPY --from=builder --chown=node:node /workspace/api-server/node_modules ./node_modules
COPY --from=builder --chown=node:node /workspace/api-server/package.json ./
COPY --chown=node:node api-server/docker/browser-runtime.Dockerfile ./browser-runtime.Dockerfile
# WORA OS core persists missions/agents/memory here (mounted volume in compose).
RUN mkdir -p /app/data /app/data/runtime && chown node:node /app/data /app/data/runtime

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.mjs"]
