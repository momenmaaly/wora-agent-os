# WORA personal version, single-container image for the personal build (Azure VM).
#
# Build context: repository root (the same context api-server/Dockerfile uses),
# so `shared/` and `api-server/` are both available.
#
#   docker build -f deploy/single-container/Dockerfile -t wora-personal:dev .
#
# What is inside: redis-server (loopback only), a socat forwarder that publishes
# the API, the API itself, and the OS worker. See entrypoint.sh for the order.

FROM node:24-alpine AS builder
WORKDIR /workspace
# `tsc --noEmit` over src + shared needs roughly 2-3 GB. The default V8 heap
# aborts with exit 134 on a build host that small, so give the builder room.
ENV NODE_OPTIONS=--max-old-space-size=4096

COPY shared ./shared
COPY api-server/package*.json ./api-server/

WORKDIR /workspace/api-server
RUN npm ci

COPY api-server/ ./
# Typecheck is the memory-heavy step (tsc over src + shared wants roughly 2-3 GB
# and aborts the default V8 heap on a small host). A 2 GiB build host passes
# --build-arg SKIP_TYPECHECK=1 and runs the build alone; CI owns the type gate.
ARG SKIP_TYPECHECK=0
RUN if [ "$SKIP_TYPECHECK" = "1" ]; then \
      npm run build; \
    else \
      npm run typecheck && npm run build; \
    fi \
 && npm prune --omit=dev

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=development

# redis-server and socat are the two additions over api-server/Dockerfile.
# git is required by marketplace sync; patch and ca-certificates as upstream.
# /data is where the entrypoint insists the database, workspace and runtime
# live; creating it here means the container still boots when the panel forgets
# the volume, instead of failing on the first mkdir as the node user.
RUN apk add --no-cache redis socat git patch ca-certificates tini su-exec \
  && mkdir -p /data/workspace /data/runtime \
  && chown -R node:node /data

COPY --from=builder --chown=node:node /workspace/api-server/dist ./dist
COPY --from=builder --chown=node:node /workspace/api-server/node_modules ./node_modules
COPY --from=builder --chown=node:node /workspace/api-server/package.json ./
COPY --chown=node:node deploy/single-container/entrypoint.sh ./entrypoint.sh
RUN chmod 0755 /app/entrypoint.sh

# The entrypoint drops from root to node when the panel starts it as root, so a
# volume the panel mounts as root-owned still works.
# Public port served by the socat forwarder. The API itself stays on
# 127.0.0.1:4000 because development mode binds loopback only.
ENV WORA_PUBLIC_PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

ENTRYPOINT ["/sbin/tini", "--", "/app/entrypoint.sh"]
