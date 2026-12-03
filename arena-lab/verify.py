"""Independent verification of this lab's own outputs.

The point is to check the work from outside the process that produced it:
  1. re-run the engineering test suite in a fresh Node process;
  2. re-run every experiment in a fresh Python process into a scratch directory;
  3. compare the new numbers against the committed evidence with a tolerance;
  4. validate the structural integrity of every evidence file.

A verifier that only re-reads the files it is verifying proves nothing, so the
re-computation is done by subprocess, not by import.

Run: ../.venv/bin/python verify.py
"""
from __future__ import annotations

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parent
RESEARCH = ROOT / "research"
EVIDENCE = ROOT / "evidence"
PY = sys.executable


def run(cmd, cwd, env=None, timeout=1800):
    t0 = time.time()
    proc = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    return {"cmd": cmd, "returncode": proc.returncode, "stdout": proc.stdout[-4000:],
            "stderr": proc.stderr[-4000:], "seconds": round(time.time() - t0, 2)}


def flatten_numbers(obj, prefix=""):
    out = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            out.update(flatten_numbers(v, f"{prefix}/{k}"))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            out.update(flatten_numbers(v, f"{prefix}[{i}]"))
    elif isinstance(obj, bool):
        out[prefix] = obj
    elif isinstance(obj, (int, float)):
        out[prefix] = float(obj)
    return out


def compare(committed: dict, fresh: dict, rtol=1e-6, atol=1e-9):
    a, b = flatten_numbers(committed), flatten_numbers(fresh)
    shared = set(a) & set(b)
    missing = sorted(set(a) - set(b))
    numeric = []
    for key in shared:
        va, vb = a[key], b[key]
        if isinstance(va, bool) or isinstance(vb, bool):
            numeric.append((key, va == vb, va, vb))
        else:
            ok = abs(va - vb) <= atol + rtol * abs(va)
            numeric.append((key, ok, va, vb))
    mismatches = [{"key": k, "committed": va, "fresh": vb} for k, ok, va, vb in numeric if not ok]
    return {"compared": len(numeric), "mismatches": mismatches, "missing_in_fresh": missing}


EXPERIMENTS = [
    ("e1_compositional.json", "e1_composition.py"),
    ("e2_causal.json", "e2_causal.py"),
    ("e3_continual.json", "e3_continual.py"),
    ("e4_synthesis.json", "e4_synthesis.py"),
    ("e4_scaling.json", "e4_scaling_sweep.py"),
    ("e1_diagnostic.json", "e1_diagnose.py"),
    ("stats.json", "stats.py"),  # must run last: reads the other evidence files
]

REQUIRED_FIELDS = ("experiment", "generated_utc", "verdict")
OPTIONAL_FIELDS = {"stats.json": ("tests",)}  # stats.json has no experiment/verdict


def main():
    report = {"verifier": "arena-lab/verify.py", "started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
              "checks": [], "ok": True}

    # 1. Engineering suite, fresh process.
    node = run(["node", "--test", "--test-reporter=tap"], ROOT / "eng" / "missionqueue")
    passed = failed = None
    for line in node["stdout"].splitlines():
        if line.startswith("# pass "):
            passed = int(line.split()[-1])
        if line.startswith("# fail "):
            failed = int(line.split()[-1])
    check = {"name": "engineering_test_suite", "returncode": node["returncode"],
             "passed": passed, "failed": failed, "seconds": node["seconds"],
             "ok": node["returncode"] == 0 and failed == 0}
    report["checks"].append(check)
    report["ok"] &= check["ok"]

    # 2. Structural integrity of every evidence file.
    for fname, _ in EXPERIMENTS:
        path = EVIDENCE / fname
        try:
            payload = json.loads(path.read_text())
            required = OPTIONAL_FIELDS.get(fname, REQUIRED_FIELDS)
            missing = [f for f in required if f not in payload]
            ok = not missing
            info = {"name": f"structure:{fname}", "ok": ok, "missing_fields": missing}
        except Exception as exc:  # noqa: BLE001 - verifier must not crash on bad evidence
            info = {"name": f"structure:{fname}", "ok": False, "error": repr(exc)}
        report["checks"].append(info)
        report["ok"] &= info["ok"]

    # 3. Reproduction in a fresh process, into a scratch directory.
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="arena-verify-"))
    for fname, script in EXPERIMENTS:
        env = os.environ.copy()
        env["ARENA_EVIDENCE_DIR"] = str(scratch)
        env["PYTHONPATH"] = str(RESEARCH)
        proc = run([PY, script], RESEARCH, env=env)
        fresh_path = scratch / fname
        entry = {"name": f"reproduce:{script}", "returncode": proc["returncode"],
                 "seconds": proc["seconds"]}
        if proc["returncode"] != 0 or not fresh_path.exists():
            entry.update(ok=False, stderr=proc["stderr"][-1500:], stdout=proc["stdout"][-1500:])
        else:
            committed = json.loads((EVIDENCE / fname).read_text())
            fresh = json.loads(fresh_path.read_text())
            cmp = compare(committed, fresh)
            entry.update(ok=not cmp["mismatches"], comparison=cmp)
        report["checks"].append(entry)
        report["ok"] &= entry["ok"]

    shutil.rmtree(scratch, ignore_errors=True)
    report["finished_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    out = EVIDENCE / "verification.json"
    out.write_text(json.dumps(report, indent=2) + "\n")

    for c in report["checks"]:
        status = "PASS" if c["ok"] else "FAIL"
        detail = ""
        if "passed" in c:
            detail = f" tests {c['passed']}/{c['passed'] + (c['failed'] or 0)}"
        if "comparison" in c:
            detail = f" numbers={c['comparison']['compared']} mismatches={len(c['comparison']['mismatches'])}"
        print(f"[{status}] {c['name']}{detail}")
    print(f"\nOVERALL: {'PASS' if report['ok'] else 'FAIL'}  ->  {out}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
