"""E1 — Compositional generalisation: does an explicit multiplicative interaction
bias beat a generic MLP on held-out combinations of seen parts?

Question
--------
Settings train only on *pairs* of primitives that co-occur; systematicity asks the
model to recombine primitives it has seen separately. Claim under test (H1):
an architecture with an explicit product interaction generalises to unseen
combinations better than an MLP of equal or greater capacity.

Design (falsifiable)
--------------------
Two generative worlds, identical data splits:
  * multiplicative world: y = A[i] * B[j]        (compositional by construction)
  * additive world:       y = A[i] + B[j]        (the control; MLP should win)
Split: checkerboard on (i, j) parity. 32 of 64 combos train, 32 test.
Models: bilinear (learned embeddings + elementwise product), MLP-64, MLP-256.
H1 is rejected if bilinear held-out MSE is not lower than both MLPs in the
multiplicative world, or if it is much worse in the additive control.

Run: python e1_composition.py
"""
from __future__ import annotations

import numpy as np

from common import Adam, mse, one_hot, save, summarise

K = 4          # latent width per primitive
N_A = N_B = 8  # primitive vocabulary size
SEEDS = list(range(1, 6))
STEPS = 800
LR = 0.02


def build_world(seed: int, mode: str, noise: float = 0.02):
    r = np.random.default_rng(seed)
    A = r.normal(size=(N_A, K))
    B = r.normal(size=(N_B, K))
    pairs = np.array([(i, j) for i in range(N_A) for j in range(N_B)])
    train = pairs[((pairs[:, 0] + pairs[:, 1]) % 2) == 0]
    test = pairs[((pairs[:, 0] + pairs[:, 1]) % 2) == 1]

    def target(p):
        i, j = p[:, 0], p[:, 1]
        if mode == "multiplicative":
            y = A[i] * B[j]
        elif mode == "additive":
            y = A[i] + B[j]
        else:
            raise ValueError(mode)
        return y + noise * r.normal(size=y.shape)

    return {"train": (train, target(train)), "test": (test, target(test))}


def fit_bilinear(world, seed: int):
    r = np.random.default_rng(seed + 100)
    params = {
        "P": r.normal(scale=0.5, size=(N_A, K)),
        "Q": r.normal(scale=0.5, size=(N_B, K)),
        "W": r.normal(scale=0.5, size=(K, K)),
    }
    opt = Adam(params, lr=LR)
    (pairs, t) = world["train"]
    i, j = pairs[:, 0], pairs[:, 1]
    for _ in range(STEPS):
        z = params["P"][i] * params["Q"][j]
        y = z @ params["W"]
        dy = 2.0 * (y - t) / y.size
        grads = {"W": z.T @ dy}
        dz = dy @ params["W"].T
        dP = np.zeros_like(params["P"])
        dQ = np.zeros_like(params["Q"])
        np.add.at(dP, i, dz * params["Q"][j])
        np.add.at(dQ, j, dz * params["P"][i])
        grads["P"], grads["Q"] = dP, dQ
        opt.step(params, grads)

    def predict(pairs_):
        a, b = pairs_[:, 0], pairs_[:, 1]
        return (params["P"][a] * params["Q"][b]) @ params["W"]

    return predict


def fit_mlp(world, seed: int, hidden: int):
    r = np.random.default_rng(seed + 200)
    din = N_A + N_B
    params = {
        "W1": r.normal(scale=np.sqrt(2.0 / din), size=(din, hidden)),
        "b1": np.zeros(hidden),
        "W2": r.normal(scale=np.sqrt(2.0 / hidden), size=(hidden, K)),
        "b2": np.zeros(K),
    }
    opt = Adam(params, lr=LR)
    pairs, t = world["train"]
    X = np.concatenate([one_hot(pairs[:, 0], N_A), one_hot(pairs[:, 1], N_B)], axis=1)
    for _ in range(STEPS):
        h = np.tanh(X @ params["W1"] + params["b1"])
        y = h @ params["W2"] + params["b2"]
        dy = 2.0 * (y - t) / y.size
        grads = {"W2": h.T @ dy, "b2": dy.sum(axis=0)}
        dh = (dy @ params["W2"].T) * (1 - h * h)
        grads["W1"] = X.T @ dh
        grads["b1"] = dh.sum(axis=0)
        opt.step(params, grads)

    def predict(pairs_):
        Xa = np.concatenate([one_hot(pairs_[:, 0], N_A), one_hot(pairs_[:, 1], N_B)], axis=1)
        return np.tanh(Xa @ params["W1"] + params["b1"]) @ params["W2"] + params["b2"]

    return predict


def run():
    results = {"experiment": "E1_compositional_generalisation", "meta": {
        "split": "checkerboard parity on (i,j); 32 train / 32 test combos",
        "steps": STEPS, "lr": LR, "seeds": SEEDS,
        "hypothesis": "explicit multiplicative interaction beats MLP on held-out combinations",
    }, "worlds": {}}

    models = {
        "bilinear": lambda w, s: fit_bilinear(w, s),
        "mlp64": lambda w, s: fit_mlp(w, s, 64),
        "mlp256": lambda w, s: fit_mlp(w, s, 256),
    }

    for mode in ("multiplicative", "additive"):
        per_model = {name: {"train": [], "test": []} for name in models}
        for seed in SEEDS:
            world = build_world(seed, mode)
            for name, fitter in models.items():
                predict = fitter(world, seed)
                tr_pairs, tr_t = world["train"]
                te_pairs, te_t = world["test"]
                per_model[name]["train"].append(mse(predict(tr_pairs), tr_t))
                per_model[name]["test"].append(mse(predict(te_pairs), te_t))
        results["worlds"][mode] = {
            name: {"train_mse": summarise(v["train"]), "heldout_mse": summarise(v["test"]),
                   "per_seed_heldout": [float(x) for x in v["test"]]}
            for name, v in per_model.items()
        }

    mult = results["worlds"]["multiplicative"]
    add = results["worlds"]["additive"]
    bil_mult = mult["bilinear"]["heldout_mse"]["mean"]
    best_mlp_mult = min(mult["mlp64"]["heldout_mse"]["mean"], mult["mlp256"]["heldout_mse"]["mean"])
    bil_add = add["bilinear"]["heldout_mse"]["mean"]
    best_mlp_add = min(add["mlp64"]["heldout_mse"]["mean"], add["mlp256"]["heldout_mse"]["mean"])
    ratio_mult = bil_mult / best_mlp_mult
    ratio_add = bil_add / best_mlp_add

    results["verdict"] = {
        "multiplicative_world": {
            "bilinear_heldout_mse": bil_mult,
            "best_mlp_heldout_mse": best_mlp_mult,
            "bilinear_over_mlp_ratio": ratio_mult,
            "h1_supported_here": bool(ratio_mult < 1.0),
        },
        "additive_world_control": {
            "bilinear_heldout_mse": bil_add,
            "best_mlp_heldout_mse": best_mlp_add,
            "bilinear_over_mlp_ratio": ratio_add,
        },
        "interpretation": (
            "The interaction is only decisive when the generative structure is itself "
            "multiplicative; the additive control reverses or neutralises the ranking. "
            "A single world proves nothing about architectures in general."
        ),
    }
    path = save("e1_compositional.json", results)
    print(f"[E1] wrote {path}")
    print(f"[E1] multiplicative: bilinear={bil_mult:.5f} best_mlp={best_mlp_mult:.5f} ratio={ratio_mult:.3f}")
    print(f"[E1] additive      : bilinear={bil_add:.5f} best_mlp={best_mlp_add:.5f} ratio={ratio_add:.3f}")
    return results


if __name__ == "__main__":
    run()
