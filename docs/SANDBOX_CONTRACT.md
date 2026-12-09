# The sandbox contract

What the running system is allowed to do on its own, and what it can never
reach. Every clause names the file that enforces it. Where the code does not
enforce a clause yet, the clause says **GAP** and what is missing.

This is not a policy document. It is a description of walls that are already in
the code, written down so that a change to any of them is a visible change to a
promise rather than an accident in a diff.

---

## 1. Open, with no ceiling

Inside its workspace the system is not rationed by permission. It is rationed
only by time, tokens and money, which are separate walls (2.6).

**1.1 Read anything in the workspace.** The runtime session mounts one directory
and nothing else: `-v ${dir}:/workspace:rw`, `-w /workspace`
(`api-server/src/runtime/providers.ts`, docker provider `create`). There is no
host path in the mount list, so "read anything" means anything it owns.

**1.2 Write and run code.** The container root is `--read-only`; the workspace is
the only writable path, plus a 64 MB `tmpfs` at `/tmp` mounted `noexec,nosuid`.
Executions run as the unprivileged host uid/gid (`--user ${uid}:${gid}`) with a
timeout clamped to 120 s (`providers.ts`, `exec`). Commands are not filtered by
name: whatever the shell can run inside the image, it runs.

**1.3 Invent methods and combine fields.** Nothing in the tool layer enumerates
permitted algorithms, research questions or combinations of fields. Missions are
planned from an objective by the orchestrator and the agent roster
(`api-server/src/os/orchestrator.ts`), and the research loop seeds and runs its
own experiments (`os/research-loop.ts`, `os/experiment.ts`). The gate on what it
may try is the tool allowlist of the agent profile, not a list of approved ideas.

**1.4 Run experiments until the budget stops it, not until a count stops it.**
The research loop, the experiment tick and the ASI experiment tick run on their
own cadence in the worker (`os/worker.ts`), bounded by the execution budget's
daily ceilings: missions per day, task runs per mission (default 40), AI tokens
per day, research minutes per day, cost per day and per month, consecutive
failures (`os/execution-budget.ts`, `DEFAULT_BUDGET`). There is no "number of
attempts at a hard problem" limit.

**1.5 Fix its own failures.** A failed task is retried inside the mission up to
the attempt limit, a mission that exhausts its runs is capped and backed off
rather than retried forever (`os/retry-policy.ts`), and a mission that ended
because the process died is resumed in place by `reconcileMaster`
(`os/mission-runtime.ts`), keeping the tasks it had already completed, and only
a mission that failed on its own merits is re-queued as a recovery item. The
system repairs itself without being asked.

---

## 2. Closed from outside

**2.1 His accounts.** The sandbox container is created with an explicit
environment and no secret material is passed into it; the keyring lives in the
API process (`WORA_SECRET_KEY_FILE`, `api-server/src/os/secrets.ts`,
`api-server/src/security/field-crypto.ts`), and sealed fields are opened there,
not in the container. **GAP:** no test asserts that the container environment is
free of secrets; today that is true because nothing puts them there, not because
something checks.

**2.2 His money.** A money action is the only thing that stops the system on
purpose: `requiresHumanApproval` returns true for anything that spends
(`os/governance.ts`). Three walls hold it in place:

- the requester cannot approve their own request (`decideApproval`: "The
  requester cannot approve or deny their own high-risk request");
- an approval is bound to the exact payload, scope, mission and action class, and
  is consumed once (`consumeApproval`);
- the default action budget allows no spend at all (`DEFAULT_ACTION_BUDGET`,
  `maxAmountUsd: 0` in `governance.ts`), so the system cannot spend until the
  owner sets a limit on purpose.

An approval that is never answered expires and can no longer be used
(`isApprovalExpired`, plus the triggers in `os/migrations.ts`), and patch 0007
records the expiry as evidence instead of leaving a silent hole.

**2.3 His email.** No mail credentials exist anywhere in the deployment
environment list (`docker-compose.prod.yml`, `api` and `os-worker`). **GAP:** if
an email integration is ever connected, nothing in this contract prevents a
mission from using it; the wall would then be the tool allowlist, not this
document.

**2.4 The verifier.** Verification is not something the executor does to itself.
`verifyMissionOutcome` (`os/outcome-verification.ts`) runs in the API process over
stored task evidence after the work is finished, and a mission that completed
without verifiable evidence is recorded as `unverified` rather than upgraded
(`finalizeMission`, `os/orchestrator.ts`). The sandbox produces evidence; it does
not decide whether the evidence passes.

**2.5 The audit log.** `audit()` (`os/db.ts`) only ever inserts. No production
code path updates or deletes `os_audit`; the only `DELETE FROM os_audit` I could
find in the code is a test fixture. **GAP:** that is a convention held by the
code, not a database rule. A compromised API process could rewrite the table. A
trigger that rejects `UPDATE` and `DELETE` on `os_audit` would turn the convention
into a wall.

**2.6 The spend cap.** Cost and usage ceilings are enforced per tick from
`os/execution-budget.ts`: `maxCostUsdPerDay`, `maxCostUsdPerMonth`,
`maxAiTokensPerDay`, `maxResearchRuntimeMinutesPerDay`, `maxMissionsPerDay`,
`maxConsecutiveFailures`. When a ceiling is hit the worker stops that kind of work
and records why (`budgetStopped` in the tick record) instead of continuing
quietly. Owner-created missions are deliberately exempt from the autonomy stop
switch but not from the cost ceilings (the comment on owner missions in
`execution-budget.ts`).

---

## 3. The walls themselves

These are the mechanisms, as opposed to the rules above.

**3.1 No network by default.** A sandbox container is created with
`--network none` unless the caller explicitly asks for bridge
(`runtime/providers.ts`: `const network = input.allowNetwork === true ? 'bridge'
: 'none'`). The browser runtime is stricter: its own network
`wora-browser-egress` is created `--internal` and traffic goes through the proxy
(`runtime/browser-docker.ts`), and a direct chromium run is `--network none`.

**3.2 No privilege inside.** Every sandbox container is `--read-only`,
`--cap-drop ALL`, `--security-opt no-new-privileges`, with `--pids-limit`,
`--memory` and `--cpus` set, running as a non-root uid/gid. The browser container
adds a 256 MB `tmpfs` at `/tmp` and `--pids-limit 256`
(`runtime/browser-docker.ts`, `browserContainerSecurityArgs`).

**3.3 The API never holds the host Docker socket.** It talks to a dedicated
daemon over TLS (`DOCKER_HOST: tcp://docker:2376`, the `runtime-docker` service in
`docker-compose.prod.yml`), and the sandbox network is separate from the database
network: `wora-runtime-net` is declared `internal: true`.

**3.4 The worker cannot poll a foreign workspace.** Since patch 0003 the worker
reads the database before it starts its loops and refuses to run when the database
already has workspaces and none of them is the configured one
(`os/worker-workspace.ts`).

**3.5 The record survives the process.** A mission that ends without reaching its
normal close-out - interrupted by a restart, or cancelled - still gets an artifact
and outcome evidence (patch 0007, `os/mission-evidence.ts`), and
`scripts/alpha-evidence-check.sh` fails if any mission in a window has neither.

---

## 4. What this contract does not claim

- It does not claim the sandbox cannot be escaped. It claims the container is
  created without capabilities, without a writable root, without the host socket
  and without network unless asked.
- It does not claim the system cannot be wrong. It claims the record of what it
  did is written by the process that did it, verified by a different component,
  and readable afterwards.
- It does not claim the walls are complete. Section 2 lists four places where the
  wall is a convention or a tool allowlist rather than a mechanism, and each is
  marked GAP with what would close it.
