"""Перенос силуэта: модель-образец CLO (OBJ) «перелепляется» по форме другой модели, мелкие детали остаются.

Запуск (Python из Blender, bpy — нужен для импорта clo_import):
    python tools/garment/tee_reshape.py <детали.obj> <силуэт.obj> <out.obj>

Зачем: у первой мужской футболки CLO (детали.obj) хорошие складки, плотность ткани, воротник и окантовка рукавов,
но она надета на манекен с грудью; у второй (силуэт.obj) — прямой мужской силуэт. Берём первую и меняем только
крупную форму корпуса.

Как: у каждой модели корпус (перед + спинка, лицевая сторона) описывается радиусом R(t, θ) вокруг оси по высоте:
t — доля высоты от верха плеч до низа, θ — угол вокруг оси. R сильно сглаживается — остаётся только силуэт без
складок. Каждая вершина первой модели (все детали, вместе с рукавами, воротником, изнанкой и строчками) сдвигается
по радиусу на разницу силуэтов R₂ − R₁ и вместе с осью (ниже подмышек; выше — плавно до нуля). Сдвиг плавный, поэтому складки, толщина и швы сохраняются;
развёртка (выкройки) не меняется. Длина изделия, плечи и проймы остаются от первой модели.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from clo_import import TSHIRT_MAP, read_obj, scale  # noqa: E402

# детали первой футболки CLO (образец OBJ_1/OBJ_0) — перед 3, спинка 0; второй (OBJ_2) — перед 21, спинка 18
DETAIL_BODY = [3, 0]
SHAPE_BODY = [21, 18]
SHAPE_MAP = {"front": [21], "back": [18], "sleeve_left": [12], "sleeve_right": [15], "neck": [0, 9, 3, 6]}
NT, NA = 80, 96          # сетка силуэта: по высоте и по углу
# плечи и проймы остаются от первой модели (у второй плечи шире — при переносе выходит «ступенька»):
# силуэт меняем ниже подмышек, плавно — от T0 до T1 доли высоты
T0, T1 = 0.15, 0.30
SIG_T, SIG_A = 4.0, 3.0  # сглаживание в ячейках (~50 мм по высоте, ~11° по кругу) — складки мельче


def smooth(R, st, sa):
    """Гаусс по высоте (края — повтор) и по кругу (замкнуто)."""
    def kern(s):
        x = np.arange(-int(3 * s), int(3 * s) + 1)
        k = np.exp(-x ** 2 / (2 * s * s))
        return k / k.sum()
    kt, ka = kern(st), kern(sa)
    pt, pa = len(kt) // 2, len(ka) // 2
    Rp = np.pad(R, ((pt, pt), (0, 0)), mode="edge")
    R = np.stack([np.convolve(Rp[:, j], kt, "valid") for j in range(R.shape[1])], 1)
    Rp = np.pad(R, ((0, 0), (pa, pa)), mode="wrap")
    return np.stack([np.convolve(Rp[i], ka, "valid") for i in range(R.shape[0])], 0)


def fill(R):
    """Пустые ячейки (вырез горловины, проймы) — от ближайших заполненных: сначала по кругу, потом по высоте."""
    R = R.copy()
    for i in range(R.shape[0]):
        row, ok = R[i], ~np.isnan(R[i])
        if ok.sum() >= 2:
            a = np.arange(R.shape[1])
            R[i] = np.interp(a, a[ok], row[ok], period=R.shape[1])
    for j in range(R.shape[1]):
        col, ok = R[:, j], ~np.isnan(R[:, j])
        if ok.any():
            t = np.arange(R.shape[0])
            R[:, j] = np.interp(t, t[ok], col[ok])
    return R


def silhouette(P):
    """Ось (центр x, z по высоте) и сглаженный радиус R(t, θ) корпуса; P — вершины корпуса в мм."""
    top, bot = P[:, 1].max(), P[:, 1].min()
    t = (top - P[:, 1]) / (top - bot)
    ti = np.clip((t * NT).astype(int), 0, NT - 1)
    cx, cz = np.zeros(NT), np.zeros(NT)
    for i in range(NT):
        s = P[ti == i]
        cx[i] = (s[:, 0].min() + s[:, 0].max()) / 2 if len(s) else np.nan
        cz[i] = (s[:, 2].min() + s[:, 2].max()) / 2 if len(s) else np.nan
    k = np.arange(NT)
    cx = np.interp(k, k[~np.isnan(cx)], cx[~np.isnan(cx)])
    cz = np.interp(k, k[~np.isnan(cz)], cz[~np.isnan(cz)])
    cx, cz = smooth(cx[:, None], SIG_T, 0.5)[:, 0], smooth(cz[:, None], SIG_T, 0.5)[:, 0]
    a = np.arctan2(P[:, 0] - cx[ti], P[:, 2] - cz[ti])
    ai = ((a + np.pi) / (2 * np.pi) * NA).astype(int) % NA
    r = np.hypot(P[:, 0] - cx[ti], P[:, 2] - cz[ti])
    R = np.full((NT, NA), np.nan)
    order = np.lexsort((ai, ti))
    key = ti[order] * NA + ai[order]
    starts = np.r_[0, np.flatnonzero(np.diff(key)) + 1]
    for s, e in zip(starts, np.r_[starts[1:], len(key)]):
        R[ti[order[s]], ai[order[s]]] = np.median(r[order[s:e]])
    return dict(top=top, bot=bot, cx=cx, cz=cz, R=smooth(fill(R), SIG_T, SIG_A))


def main():
    det_path, shp_path, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    V1, VT1, F1, FT1, b1 = read_obj(det_path)
    V2, VT2, F2, FT2, b2 = read_obj(shp_path)
    mm1 = scale(V1, VT1, F1, FT1, b1, TSHIRT_MAP, "tshirt")[1] * 1000
    mm2 = scale(V2, VT2, F2, FT2, b2, SHAPE_MAP, "tshirt")[1] * 1000
    P1 = V1 * mm1
    S1 = silhouette(P1[np.unique(F1[np.isin(b1, DETAIL_BODY)])])
    S2 = silhouette(V2[np.unique(F2[np.isin(b2, SHAPE_BODY)])] * mm2)

    # каждая вершина первой модели: положение на силуэте (t, θ) → сдвиг по радиусу и смещение оси
    t = np.clip((S1["top"] - P1[:, 1]) / (S1["top"] - S1["bot"]), 0, 1)
    tf = t * NT - 0.5
    i0 = np.clip(np.floor(tf).astype(int), 0, NT - 1)
    i1 = np.clip(i0 + 1, 0, NT - 1)
    wt = np.clip(tf - i0, 0, 1)
    lerp_t = lambda arr: arr[i0] * (1 - wt) + arr[i1] * wt  # noqa: E731
    cx1, cz1 = lerp_t(S1["cx"]), lerp_t(S1["cz"])
    dx, dz = P1[:, 0] - cx1, P1[:, 2] - cz1
    a = np.arctan2(dx, dz)
    r = np.hypot(dx, dz)
    af = (a + np.pi) / (2 * np.pi) * NA - 0.5
    j0 = np.floor(af).astype(int) % NA
    j1 = (j0 + 1) % NA
    wa = af - np.floor(af)

    def at(R):
        return ((R[i0, j0] * (1 - wa) + R[i0, j1] * wa) * (1 - wt) + (R[i1, j0] * (1 - wa) + R[i1, j1] * wa) * wt)

    w = np.clip((t - T0) / (T1 - T0), 0, 1)
    w = w * w * (3 - 2 * w)
    dR = (at(S2["R"]) - at(S1["R"])) * w
    # ось: по x модели симметричны — центр не двигаем; по глубине — как у силуэта (положение относительно плеч)
    dcz = ((lerp_t(S2["cz"]) - S2["cz"][0]) - (cz1 - S1["cz"][0])) * w
    rn = np.maximum(r + dR, 0.2 * r)
    Pn = P1.copy()
    Pn[:, 0] = cx1 + rn * np.sin(a)
    Pn[:, 2] = cz1 + dcz + rn * np.cos(a)
    Vn = Pn / mm1
    print(f"сдвиг по радиусу, мм: медиана {np.median(np.abs(dR)):.1f}, 95% {np.percentile(np.abs(dR), 95):.1f}, "
          f"макс {np.abs(dR).max():.1f}; ось по глубине: до {np.abs(dcz).max():.1f}")

    # OBJ: те же строки, только новые координаты вершин
    k = 0
    with det_path.open() as src, out.open("w") as dst:
        for line in src:
            if line.startswith("v "):
                x, y, z = Vn[k]
                dst.write(f"v {x:.6f} {y:.6f} {z:.6f}\n")
                k += 1
            else:
                dst.write(line)
    print("OBJ:", out, k, "вершин")


if __name__ == "__main__":
    main()
