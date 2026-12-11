"""Футболка из двух образцов CLO: перед — из одного, спинка, рукава и воротник — из другого.

Запуск (Python из Blender, bpy — нужен для импорта clo_import):
    python tools/garment/tee_combine.py <основа.obj> <перед.obj> <out.obj>

Основа (OBJ_1) — футболка со спинкой, рукавами и воротником, которые нам нравятся, но перед у неё с грудью.
Перед берём из второго образца (OBJ_2, прямой мужской). Чтобы швы сошлись без щелей, край нового переда
притягивается к краю старого переда (а он сшит со спинкой, рукавами и воротником):
  1. точки края сопоставляются по выкройке (обе детали приведены к одному габариту);
  2. новый перед целиком переносится и поворачивается к старому (наименьшие квадраты);
  3. остаток — плавный изгиб (тонкая пластина по координатам выкройки): край точно на месте старого,
     середина (грудь) почти не меняется.
Выкройка переда — новая, в истинном размере (в масштабе развёртки основы). Изнанка и кромка переда
двигаются так же, как лицевая сторона.

На выходе OBJ основы, где блоки переда (3, 4, 5) заменены на перед второго образца: clo_import.py читает его
с обычной картой деталей футболки.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from clo_import import TSHIRT_MAP, boundary_loop, read_obj, scale  # noqa: E402

BASE_FRONT = [3, 4, 5]     # перед основы: лицевая, изнанка, кромка
NEW_FRONT = [21, 22, 23]   # перед второго образца
NEW_MAP = {"front": [21], "back": [18], "sleeve_left": [12], "sleeve_right": [15], "neck": [0, 9, 3, 6]}
N_CTRL = 900               # опорных точек края для изгиба
SMOOTH = 1e-6              # сглаживание изгиба (0 — точно через опорные точки)


def vert_uv(F, FT, faces_mask, n):
    """Точка развёртки для каждой вершины детали (у отдельной детали она одна)."""
    uv = np.full(n, -1)
    uv[F[faces_mask].ravel()] = FT[faces_mask].ravel()
    return uv


def tps_fit(X, Y, lam):
    """Тонкая пластина X (2D) → Y (3D)."""
    def U(r2):
        return np.where(r2 > 0, r2 * np.log(np.maximum(r2, 1e-30)), 0) / 2
    n = len(X)
    K = U(((X[:, None] - X[None]) ** 2).sum(-1)) + lam * np.eye(n)
    P = np.c_[np.ones(n), X]
    A = np.block([[K, P], [P.T, np.zeros((3, 3))]])
    W = np.linalg.solve(A, np.r_[Y, np.zeros((3, Y.shape[1]))])

    def f(Q):
        out = np.c_[np.ones(len(Q)), Q] @ W[n:]
        for s in range(0, len(Q), 20000):
            q = Q[s:s + 20000]
            out[s:s + 20000] += U(((q[:, None] - X[None]) ** 2).sum(-1)) @ W[:n]
        return out
    return f


def main():
    base_path, new_path, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    V1, VT1, F1, FT1, b1 = read_obj(base_path)
    V2, VT2, F2, FT2, b2 = read_obj(new_path)
    uv1_mm, m1 = scale(V1, VT1, F1, FT1, b1, TSHIRT_MAP, "tshirt")
    uv2_mm, m2 = scale(V2, VT2, F2, FT2, b2, NEW_MAP, "tshirt")
    mm1, mm2 = m1 * 1000, m2 * 1000

    # края лицевой стороны переда: 3D (мм) и выкройка (мм)
    f1 = b1 == BASE_FRONT[0]
    f2 = b2 == NEW_FRONT[0]
    L1 = np.array(boundary_loop(F1[f1].tolist()))
    L2 = np.array(boundary_loop(F2[f2].tolist()))
    u1 = vert_uv(F1, FT1, f1, len(V1))
    u2 = vert_uv(F2, FT2, np.isin(b2, NEW_FRONT), len(V2))
    Q1 = VT1[u1[L1]] * uv1_mm
    Q2 = VT2[u2[L2]] * uv2_mm

    # выкройку нового переда — в габарит старого (только для сопоставления точек и параметра изгиба)
    def frame(Q):
        lo, hi = Q.min(0), Q.max(0)
        return np.array([(lo[0] + hi[0]) / 2, hi[1]]), hi - lo
    c1, s1 = frame(Q1)
    c2, s2 = frame(Q2)
    to_frame = lambda Q: (Q - c2) * (s1 / s2) + c1  # noqa: E731

    Q2n = to_frame(Q2)
    # ближайшая точка края старого переда (по выкройке)
    d = ((Q2n[:, None] - Q1[None]) ** 2).sum(-1)
    corr = d.argmin(1)
    T = V1[L1[corr]] * mm1                 # куда должен встать край
    S = V2[L2] * mm2

    # перенос и поворот (Кабш)
    cs, ct = S.mean(0), T.mean(0)
    Uu, _, Vt = np.linalg.svd((S - cs).T @ (T - ct))
    D = np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ Uu.T))])
    R = Vt.T @ D @ Uu.T
    rigid = lambda P: (P - cs) @ R.T + ct  # noqa: E731

    # изгиб: остаток на краю → плавно по всей детали
    idx = np.linspace(0, len(L2) - 1, min(N_CTRL, len(L2))).astype(int)
    f = tps_fit(Q2n[idx], T[idx] - rigid(S[idx]), SMOOTH * (s1 ** 2).sum())
    used = np.unique(F2[np.isin(b2, NEW_FRONT)])
    Pn = rigid(V2[used] * mm2)
    Qn = to_frame(VT2[u2[used]] * uv2_mm)
    Pn += f(Qn)
    edge_err = np.linalg.norm(rigid(S) + f(Q2n) - T, axis=1)
    bend = np.linalg.norm(f(Qn), axis=1)
    print(f"край: отклонение от старого шва медиана {np.median(edge_err):.1f} мм, макс {edge_err.max():.1f} мм; "
          f"изгиб детали медиана {np.median(bend):.1f} мм, макс {bend.max():.1f} мм")

    # развёртка нового переда в масштабе основы: истинный размер, на месте старого переда
    ut = np.unique(FT2[np.isin(b2, NEW_FRONT)])
    UVn = VT2[ut] * uv2_mm / uv1_mm
    old_uv = VT1[np.unique(FT1[np.isin(b1, BASE_FRONT)])]
    UVn += (old_uv.min(0) + old_uv.max(0)) / 2 - (UVn.min(0) + UVn.max(0)) / 2

    vmap = np.full(len(V2), -1)
    vmap[used] = np.arange(len(used)) + len(V1) + 1
    tmap = np.full(len(VT2), -1)
    tmap[ut] = np.arange(len(ut)) + len(VT1) + 1
    faces = {}
    for k, nb in zip(BASE_FRONT, NEW_FRONT):
        m = b2 == nb
        faces[k] = [f"f {vmap[a]}/{tmap[ta]} {vmap[b]}/{tmap[tb]} {vmap[c]}/{tmap[tc]}\n"
                    for (a, b, c), (ta, tb, tc) in zip(F2[m], FT2[m])]

    blk = -1
    with base_path.open() as src, out.open("w") as dst:
        for line in src:
            if line.startswith("usemtl"):
                blk += 1
                dst.write(line)
                if blk in faces:
                    dst.writelines(faces[blk])
                continue
            if blk in faces and line.startswith("f "):
                continue
            dst.write(line)
        dst.writelines(f"v {x:.6f} {y:.6f} {z:.6f}\n" for x, y, z in Pn / mm1)
        dst.writelines(f"vt {u:.6f} {v:.6f}\n" for u, v in UVn)
    print("OBJ:", out)


if __name__ == "__main__":
    main()
