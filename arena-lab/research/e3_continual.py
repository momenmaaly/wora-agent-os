"""E3 — Continual learning: does a diagonal-Fisher quadratic penalty (EWC-lite)
measurably reduce catastrophic forgetting versus plain sequential SGD?

Setup
-----
Three regression tasks with the same input distribution and conflicting teacher
maps (W_t: R^8 -> R^4). A 8-32(tanh)-4 network is trained on task 1, then 2, then 3.
Metric: MSE on task 1 measured (a) immediately after learning task 1 and
(b) after finishing task 3. Forgetting = (b) - (a); lower is better.

Hypothesis H3: EWC-lite (lambda > 0) yields lower forgetting than naive SGD.
Falsifier: mean forgetting(EWC) >= mean forgetting(naive) over seeds.

This is a *small* test: 3 tasks, one hidden layer, 500 steps. It can only speak to
this regime, and the writeup says so.
"""
from __future__ import annotations

import numpy as np

from common import Adam, mse, save, summarise

D_IN, HID, D_OUT = 8, 32, 4
N_PER_TASK = 256
STEPS = 500
LR = 0.02
EWC_LAMBDA = 50.0
SEEDS = list(range(1, 6))
N_TASKS = 3


def make_task(rng: np.random.Generator, seed_task: int):
    tr = np.random.default_rng(10_000 + seed_task)
    W = tr.normal(size=(D_IN, D_OUT))
    X = rng.normal(size=(N_PER_TASK, D_IN))
    Y = X @ W
    return X, Y


def init_params(seed: int) -> dict:
    r = np.random.default_rng(seed)
    return {
        "W1": r.normal(scale=0.5, size=(D_IN, HID)),
        "b1": np.zeros(HID),
        "W2": r.normal(scale=0.5, size=(HID, D_OUT)),
        "b2": np.zeros(D_OUT),
    }


def forward(params, X):
    h = np.tanh(X @ params["W1"] + params["b1"])
    return h, h @ params["W2"] + params["b2"]


def grads_for(params, X, Y):
    h, y = forward(params, X)
    dy = 2.0 * (y - Y) / y.size
    g = {"W2": h.T @ dy, "b2": dy.sum(axis=0)}
    dh = (dy @ params["W2"].T) * (1 - h * h)
    g["W1"] = X.T @ dh
    g["b1"] = dh.sum(axis=0)
    return g, mse(y, Y)


def evaluate(params, tasks):
    return [mse(forward(params, X)[1], Y) for X, Y in tasks]


def train_task(params, X, Y, steps, anchors=None, fisher=None, lam=0.0, seed=0):
    opt = Adam(params, lr=LR)
    for _ in range(steps):
        g, _ = grads_for(params, X, Y)
        if anchors is not None and lam > 0:
            for k in params:
                g[k] = g[k] + lam * fisher[k] * (params[k] - anchors[k])
        opt.step(params, g)
    return params


def fisher_diag(params, X, Y):
    """Diagonal Fisher approximation: mean squared gradient over samples (per-sample grads)."""
    F = {k: np.zeros_like(v) for k, v in params.items()}
    n = X.shape[0]
    for i in range(n):
        xi, yi = X[i: i + 1], Y[i: i + 1]
        g, _ = grads_for(params, xi, yi)
        for k in F:
            F[k] += g[k] ** 2
    for k in F:
        F[k] /= n
    return F


def run_sequence(mode: str, tasks, seed: int):
    params = init_params(seed)
    anchors, fisher = None, None
    acc_after = []
    for t, (X, Y) in enumerate(tasks):
        if mode == "ewc" and t > 0:
            train_task(params, X, Y, STEPS, anchors=anchors, fisher=fisher, lam=EWC_LAMBDA)
        else:
            train_task(params, X, Y, STEPS)
        acc_after.append(evaluate(params, tasks))
        if mode == "ewc":
            F = fisher_diag(params, X, Y)
            if fisher is None:
                fisher = F
                anchors = {k: v.copy() for k, v in params.items()}
            else:
                for k in fisher:
                    fisher[k] = fisher[k] + F[k]  # accumulate over tasks
                anchors = {k: v.copy() for k, v in params.items()}
    return acc_after


def run():
    results = {
        "experiment": "E3_continual_learning_ewc",
        "meta": {"tasks": N_TASKS, "steps_per_task": STEPS, "ewc_lambda": EWC_LAMBDA,
                 "seeds": SEEDS, "hidden": HID,
                 "hypothesis": "EWC-lite reduces forgetting vs naive sequential SGD"},
        "modes": {},
    }
    for mode in ("naive", "ewc"):
        forget_t1, final_t1, all_final = [], [], []
        for seed in SEEDS:
            rng = np.random.default_rng(seed)
            tasks = [make_task(rng, seed * 10 + t) for t in range(N_TASKS)]
            acc = run_sequence(mode, tasks, seed)
            forget_t1.append(acc[-1][0] - acc[0][0])
            final_t1.append(acc[-1][0])
            all_final.append(float(np.mean(acc[-1])))
        results["modes"][mode] = {
            "forgetting_task1": summarise(forget_t1),
            "final_mse_task1": summarise(final_t1),
            "final_mean_mse_all_tasks": summarise(all_final),
            "per_seed_forgetting_task1": forget_t1,
        }
    f_naive = results["modes"]["naive"]["forgetting_task1"]["mean"]
    f_ewc = results["modes"]["ewc"]["forgetting_task1"]["mean"]
    results["verdict"] = {
        "h3_supported": bool(f_ewc < f_naive),
        "forgetting_naive": f_naive,
        "forgetting_ewc": f_ewc,
        "reduction": f_naive - f_ewc,
        "caveat": ("Forgetting is difference of MSEs, not accuracy; a negative value means "
                   "later training accidentally helped task 1."),
    }
    path = save("e3_continual.json", results)
    print(f"[E3] wrote {path}")
    print(f"[E3] forgetting task1: naive={f_naive:.4f} ewc={f_ewc:.4f} reduction={f_naive - f_ewc:.4f}")
    return results


if __name__ == "__main__":
    run()
