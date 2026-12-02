"""E1 diagnostic — is the bilinear model's loss an optimisation artifact or a
genuine failure of the inductive bias?

The main E1 run found bilinear *worse* than an MLP even in the multiplicative
world. Before reporting that as a property of the bias, test the cheap alternative
explanation: the bilinear objective is non-convex in (P, Q), so Adam may simply
not find the representable solution. Sweep learning rate, step count and latent
width (K=8 over-parameterises, making the solution easier to reach).

If bilinear still loses at 8000 steps and K=8, the honest conclusion is
"the bias is representable but not reliably learnable by this procedure".
"""
from __future__ import annotations

import numpy as np

from common import Adam, mse, one_hot, save, summarise
from e1_composition import N_A, N_B, build_world, fit_mlp

K_GRID = (4, 8)
LR_GRID = (0.02, 0.005)
STEP_GRID = (800, 3000, 8000)
SEEDS = (1, 2, 3)


def fit_bilinear_k(world, seed: int, k: int, lr: float, steps: int):
    r = np.random.default_rng(seed + 100)
    params = {
        "P": r.normal(scale=0.5, size=(N_A, k)),
        "Q": r.normal(scale=0.5, size=(N_B, k)),
        "W": r.normal(scale=0.5, size=(k, 4)),
    }
    opt = Adam(params, lr=lr)
    pairs, t = world["train"]
    i, j = pairs[:, 0], pairs[:, 1]
    for _ in range(steps):
        z = params["P"][i] * params["Q"][j]
        y = z @ params["W"]
        dy = 2.0 * (y - t) / y.size
        dz = dy @ params["W"].T
        dP = np.zeros_like(params["P"])
        dQ = np.zeros_like(params["Q"])
        np.add.at(dP, i, dz * params["Q"][j])
        np.add.at(dQ, j, dz * params["P"][i])
        opt.step(params, {"P": dP, "Q": dQ, "W": z.T @ dy})

    def predict(pairs_):
        return (params["P"][pairs_[:, 0]] * params["Q"][pairs_[:, 1]]) @ params["W"]

    return predict


def run():
    grid = []
    for k in K_GRID:
        for lr in LR_GRID:
            for steps in STEP_GRID:
                te, tr = [], []
                for seed in SEEDS:
                    world = build_world(seed, "multiplicative")
                    predict = fit_bilinear_k(world, seed, k, lr, steps)
                    tr.append(mse(predict(world["train"][0]), world["train"][1]))
                    te.append(mse(predict(world["test"][0]), world["test"][1]))
                grid.append({"K": k, "lr": lr, "steps": steps,
                             "train_mse": summarise(tr), "heldout_mse": summarise(te)})

    # MLP reference at the same seeds (already 800 steps / lr 0.02 in E1)
    mlp_te = []
    for seed in SEEDS:
        world = build_world(seed, "multiplicative")
        predict = fit_mlp(world, seed, 64)
        mlp_te.append(mse(predict(world["test"][0]), world["test"][1]))

    best = min(grid, key=lambda g: g["heldout_mse"]["mean"])
    results = {
        "experiment": "E1_diagnostic_optimisation_sweep",
        "settings": {"K_grid": K_GRID, "lr_grid": LR_GRID, "step_grid": STEP_GRID, "seeds": SEEDS},
        "grid": grid,
        "mlp64_reference_heldout": summarise(mlp_te),
        "verdict": {
            "best_bilinear_heldout_mse": best["heldout_mse"]["mean"],
            "best_bilinear_setting": {kk: best[kk] for kk in ("K", "lr", "steps")},
            "mlp_heldout_mse": summarise(mlp_te)["mean"],
            "bilinear_still_loses": bool(best["heldout_mse"]["mean"] > summarise(mlp_te)["mean"]),
        },
    }
    path = save("e1_diagnostic.json", results)
    print(f"[E1d] wrote {path}")
    for g in grid:
        print(f"[E1d] K={g['K']} lr={g['lr']} steps={g['steps']}: heldout={g['heldout_mse']['mean']:.4f}")
    print(f"[E1d] MLP-64 reference: {summarise(mlp_te)['mean']:.4f}")
    return results


if __name__ == "__main__":
    run()
