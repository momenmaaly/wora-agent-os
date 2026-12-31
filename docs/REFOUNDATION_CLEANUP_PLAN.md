# Mainline refoundation & cleanup — classification and migration

Verified 2026-12-19 against current main-era code (planner and
orchestrator byte-identical to main; import graph traced from boot,
os-worker, local-worker, research entries). Old Stage-1 labels map:
KEEP->KEEP, UPGRADE->REFACTOR, REBUILD->REBUILD, REPLACE->REBUILD
(replacement built, old removed), REMOVE->REMOVE/ARCHIVE.

## Headline: planes already separable

OS plane imports legacy plane ZERO times. Legacy->OS edges only
(wora-server->os/router+roles, BrainAdapter->os/usage). Mongo/
Redis/BullMQ/Socket.IO exist only in legacy files; OS persistence
is SQLite. os-worker graph: 168 files, zero legacy. Removal is
blocked by boot host + client socket + config/health coupling,
not by OS code.

## Classification (exact paths)

KEEP: os orchestrator/planner/tools/worker/db/migrations/
mission-runtime/task-queue; governance/approvals; engineering/
code-repair; reasoning-provider/model-registry/usage; lib/
security/ runtime/ (cloud DinD, browser, local worker) extensions/;
client OS console; deps express/zod/pino/cors/highs/playwright-core.
REFACTOR: os/router split by domain; research-loop gate behind
flag + decouple tick; claims.ts wire into verdicts + DDL to
migrations; lib/config drop Mongo/Redis requirements; compose/
deploy drop mongo/redis/seed services; client contract check.
REBUILD: thin OS-only boot host replacing wora-server.ts (Express,
session endpoints, /health+/ready on SQLite, initExtensions,
graceful shutdown); client session/socket cut to /api/os mission
feed; studio/skills only if rebuilt on OS reasoning/extensions.
REMOVE (after host+client cut, reversible per commit):
api-server/src/{wora-server.ts,ai/BrainAdapter.ts,
core/SharedWorkspaceManager.ts,core/taskSignal.ts,zones.ts,
models/{Agent,AgentSkills,WorkspaceEntry}.ts,queue/AiQueue.ts,
store/{PresenceStore,AgentRuntimeStore}.ts,legacy-agents.ts,
director/recommend.ts,studio/{drafts,router}.ts,
skills/{router,store,metadata,github}.ts,scripts/seed.ts},
shared/types/index.ts, client socket office/studio/skills views,
deps mongoose/redis/bullmq/socket.io/@socket.io/redis-adapter/
@anthropic-ai/sdk/@google/genai/groq-sdk/openai/@octokit/rest/
socket.io-client, compose mongo/redis/seed/redis-insight.
ARCHIVE (preserved with index/provenance, out of prod bundle):
causal + other labs, benchmarks/eval fixtures, script-only OS
files (~39), proof/verify scripts, ASI behind flag, docs/ +
api-server/docs/ evidence bulk, arena-lab/, experiments/,
prototype/, root reports, research branches/PR evidence.
Self-improvement: REFACTOR — candidate registry keep, subset
acceptance labelling removed, lab seeding out of worker boot.

## Migration sequence + rollback

1. This PR: cognitive loop flag-off (no behaviour change).
   Rollback: revert merge / flag stays off.
2. Thin OS host behind WORA_OS_HOST=1 alongside legacy host;
   equivalence tests (routes, session, health). Rollback: flag.
3. Client socket cut behind build flag; contract check updated.
   Rollback: revert client commit.
4. Legacy removal commit(s) + deps + compose services.
   Rollback: revert; Mongo/Redis data volumes retained until
   separate data decision.
5. Labs/ASI/research-loop gating + archive moves with index.
   Rollback: flag/revert; evidence preserved in archive.
Each step: CI on exact head, Instinct review, momen merge
decision (merge affects next live block + Vercel build).

## Completed vs proposed

COMPLETED on this branch: classification verified by import
graph; cognitive-loop integration unit; branch decisions.
PROPOSED (not executed, why): legacy removal — requires thin
host + client cut first or boot/client break by design
(config hard-requires MONGO/REDIS, /ready gates on them,
client socket unconditional). Executing deletion before host
would break live cycle on merge; sequenced above instead.
