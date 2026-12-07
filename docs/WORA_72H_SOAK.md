# The 72-hour soak

The Dec 12 readiness claim is "72 continuous hours unattended, with an artifact
and an evidence record per mission". This is the run that produces that
evidence, and `scripts/alpha-soak-live.sh` is the only thing that writes it.

The runner does not assert readiness. It records what it observed, and the
verdict is computed from the recorded files.

This is not `scripts/alpha-soak.sh`. That one runs the functional soak against a
temporary database for a few minutes and proves the kernels behave. This one
runs against the live stack for a wall-clock window and writes the record the
readiness claim rests on. Keep both: the first catches breakage fast, the second
is the proof.

## What one cycle proves

Every cycle (default: every 30 minutes) does two things against the live stack:

1. **Queue mission.** It posts a mission with `execute: false` to
   `/api/os/missions` and polls until the mission reaches `completed`. Nothing
   in the runner touches the worker: if `os-worker` is not pulling and executing
   on its own, this fails.
2. **Cloud mission with an artifact.** It calls `/api/os/system/alpha-smoke`,
   which runs a real `cloud.exec` task inside the isolated runtime, captures
   `alpha-smoke.txt`, reads it back, and records an independent verification
   with an `artifact-integrity` check. The runner requires the mission id, the
   artifact id and the verification id to all come back.

Between cycles it probes `/health` and `/ready` (default: every 60 seconds) and
samples each container's restart count and health status. Free disk and
available memory are recorded with every cycle.

## Run it

The stack must already be up (`scripts/alpha-start.sh`).

Short check first, on a working host:

```bash
scripts/alpha-soak-live.sh --minutes 10 --interval-seconds 120
```

That writes a real record for a ten-minute window and tells you whether the
plumbing works before you commit three days to it.

The real run, unattended:

```bash
sudo cp deploy/systemd/wora-soak.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wora-soak
systemctl status wora-soak
journalctl -u wora-soak -f          # one line per cycle
```

The unit runs as root because it needs the Docker socket; point
`WorkingDirectory` at wherever the repo actually lives.

## The evidence

Everything lands in the run directory (`/var/lib/wora-soak/run-72h` under
systemd, or `soak-runs/<UTC stamp>` by default):

| File | Contents |
| --- | --- |
| `state.json` | Window start, target end, last cycle, and the host and commit under test |
| `cycles.jsonl` | One line per cycle: queue mission result, cloud mission result, container health, disk and memory |
| `probes.jsonl` | One line per health/readiness probe |
| `summary.json` | The computed verdict, the counts, the downtime accounting and the failing cycles |
| `SOAK.md` | The same verdict as a page you can read on a phone |
| `run.log` | One human-readable line per cycle |

Recompute a verdict at any time without touching the run:

```bash
scripts/alpha-soak-live.sh --verify /var/lib/wora-soak/run-72h
```

## Verdict rules

A run passes only if all of these hold:

- the full requested window elapsed (one interval of slack);
- every queue mission completed;
- every cloud mission completed with both an artifact and a verification record;
- downtime is at or under 1% of the window and no single outage exceeds 10
  minutes;
- no container has more than 5 restarts.

Unobserved time counts as downtime. If the runner was not running, for a reboot
or a killed process, that window cannot be claimed as uptime, so the gap is
charged against the allowance and counted in `summary.json` as
`unobservedGaps`. This is why a resumed run can still fail: it resumes the
clock, it does not forgive the gap.

A reboot is therefore tolerated only within the allowance, and it is recorded
rather than hidden. That is the honest reading of "comes up on its own after a
restart": the record shows the stack returned without a hand on it, and shows
how long it was gone.

Anything else is `fail`, and `summary.json` lists the reasons and the first
fifty failing cycles with their error text.

## Resume behaviour

A SIGTERM, a crash or a host reboot leaves the run resumable: `state.json` keeps
the original start and target end, and the unit's `Restart=on-failure` brings
the runner back. The clock is not restarted, so the 72 hours stay 72 hours.

Use `--fresh` only when you intend to throw a run away and start a new window.

## What this record does not prove

- It proves operation on one host. It is not a high-availability claim.
- It proves the queue, the runtime, the artifact path and the verification path
  work unattended. It does not prove model-driven autonomy: paid providers stay
  disabled in this Alpha.
- It records the commit under test in `state.json`; a run against a different
  commit is a different claim.
