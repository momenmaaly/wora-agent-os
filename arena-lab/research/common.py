"""Shared utilities for the ARENA capability-assessment experiments.

Design rules:
  * every experiment is seeded and its result JSON is written to arena-lab/evidence/
  * every claimed method is compared against an explicit baseline in the same script
  * no result is hand-edited: the JSON is the machine output, the report quotes it
"""
from __future__ import annotations

import json
import os
import pathlib
import time

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent
# Overridable so the verifier can re-run an experiment into a scratch directory
# without clobbering the committed evidence.
EVIDENCE = pathlib.Path(os.environ.get("ARENA_EVIDENCE_DIR", ROOT.parent / "evidence"))


class Adam:
    """Minimal Adam optimiser over a dict of numpy arrays (in-place updates)."""

    def __init__(self, params: dict, lr: float = 0.01, b1: float = 0.9, b2: float = 0.999, eps: float = 1e-8):
        self.lr, self.b1, self.b2, self.eps = lr, b1, b2, eps
        self.t = 0
        self.m = {k: np.zeros_like(v) for k, v in params.items()}
        self.v = {k: np.zeros_like(v) for k, v in params.items()}

    def step(self, params: dict, grads: dict) -> None:
        self.t += 1
        for k, p in params.items():
            g = grads[k]
            self.m[k] = self.b1 * self.m[k] + (1 - self.b1) * g
            self.v[k] = self.b2 * self.v[k] + (1 - self.b2) * g * g
            mh = self.m[k] / (1 - self.b1 ** self.t)
            vh = self.v[k] / (1 - self.b2 ** self.t)
            p -= self.lr * mh / (np.sqrt(vh) + self.eps)


def save(name: str, payload: dict) -> pathlib.Path:
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    payload = dict(payload)
    payload["generated_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    path = EVIDENCE / name
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n")
    return path


def summarise(values: list[float]) -> dict:
    a = np.asarray(values, dtype=float)
    return {
        "mean": float(a.mean()),
        "std": float(a.std(ddof=1)) if a.size > 1 else 0.0,
        "min": float(a.min()),
        "max": float(a.max()),
        "n": int(a.size),
    }


def mse(y: np.ndarray, t: np.ndarray) -> float:
    return float(np.mean((y - t) ** 2))


def relu(x: np.ndarray) -> np.ndarray:
    return np.maximum(x, 0.0)


def one_hot(idx: np.ndarray, n: int) -> np.ndarray:
    out = np.zeros((idx.size, n))
    out[np.arange(idx.size), idx] = 1.0
    return out
