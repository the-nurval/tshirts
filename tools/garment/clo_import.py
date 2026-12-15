"""Готовая модель из CLO (OBJ) → модель для сайта (GLB) и выкройки для редактора (JSON).

Запуск (Python из Blender, bpy):
    python tools/garment/clo_import.py <obj> <id> <chestHalf_мм> <out.glb> <out.json> [--map front=9,...]

Как устроен OBJ из CLO: каждая деталь — блок граней после `usemtl`; ткань двусторонняя, поэтому у детали
три блока подряд: лицевая сторона, изнанка и узкая полоска по краю (толщина). Берём лицевую сторону.
Развёртка (vt) у CLO — это сама выкройка в одном масштабе для всех деталей, поэтому форму деталей и
положение принта берём прямо из неё. Детали опознаются по номеру блока (--map). По умолчанию — по id:
свитшот (sweatshirt_*) — перед 9, спинка 6, рукава 0/3, манжеты 12/18, рибана низа 15, горловина 21+24;
футболка (купленная «TShirt Short Sleeve - Basics», gltf thick) — перед 6, спинка 0, рукава 12/9,
горловина 3 (рибана) + 15 (тесьма по спинке изнутри); женская (купленная «Women T-Shirt», gltf thick,
id women_*) — перед 0, спинка 3, рукава 6/9, горловина 12; толстовка (купленная «M020 Mens regular hoodie»,
id hoodie_*) и толстовка на молнии («M023 Regular hoodie with CF zip», id hoodie_zip_*) — см. HOODIE_MAP и
HOODIE_ZIP_MAP. У толстовки на молнии перед из двух половин: в выкройке они стоят рядом, полочками к молнии.

Масштаб: полуобхват груди образца (ширина переда по выкройке) приводится к chestHalf; остальные
размеры строятся пропорционально — модель и выкройки целиком масштабируются тем же коэффициентом.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import bpy  # noqa: I001
import bmesh
import numpy as np

TSHIRT_MAP = {"front": [6], "back": [0], "sleeve_left": [12], "sleeve_right": [9], "neck": [3, 15]}
WTSHIRT_MAP = {"front": [0], "back": [3], "sleeve_left": [6], "sleeve_right": [9], "neck": [12]}
DEFAULT_MAP = {"front": [9], "back": [6], "sleeve_left": [0], "sleeve_right": [3], "cuff_left": [12],
               "cuff_right": [18], "hem_rib": [15], "neck": [21, 24]}
# толстовка: боковые части капюшона — для печати; капюшон, карман, шнурки, молния — только для вида
HOODIE_MAP = {"front": [21], "back": [24], "sleeve_left": [33], "sleeve_right": [0], "cuff_left": [36],
              "cuff_right": [3], "hem_rib": [6], "hood_left": [12], "hood_right": [39], "hood_center": [18],
              "hood_band": [15], "side_left": [42], "side_right": [27], "pocket": [9], "cord": [45, 48]}
# у капюшона на молнии подкладка (45, 48) — та же форма изнутри
HOODIE_ZIP_MAP = {"front": [33, 39], "back": [36], "sleeve_left": [15], "sleeve_right": [0], "cuff_left": [18],
                  "cuff_right": [3], "hem_rib": [6], "hood_left": [9], "hood_right": [21], "hood_lining": [45, 48],
                  "pocket": [30, 42], "cord": [24, 27], "zip": [51, 54]}
# женская свободная с рукавом реглан («Womans Loose Fit Reglan Sleeve Hoodie», id hoodie_women_*): рибана низа
# из двух частей (перед и спинка); к средней части капюшона — тесьма по горловине спинки (26) и вставка сверху (31)
HOODIE_WOMEN_MAP = {"front": [14], "back": [19], "sleeve_left": [12], "sleeve_right": [24], "cuff_left": [6],
                    "cuff_right": [9], "hem_rib": [16, 21], "hood_left": [0], "hood_right": [3],
                    "hood_center": [29, 31, 26], "hood_band": [34, 37], "cord": [40, 43, 46, 49]}
# шоппер («Daily Bag», id bag_*): перед 9, спинка 6, ручки — две в два слоя. В образце сумка висит на плече
# под углом — разворачиваем её прямо, передом к зрителю; размер — как у образца (один)
BAG_MAP = {"front": [9], "back": [6], "handle": [0, 3, 12, 15]}
# женская оверсайз укороченная («BASIC OVERSIZED HOODIE», id hoodie_oversize_women_*): рукав спущенный, у переда,
# спинки, рукавов и капюшона есть подкладка; рибана низа из двух частей
HOODIE_OVERSIZE_MAP = {"front": [30], "back": [36], "sleeve_left": [0], "sleeve_right": [3], "cuff_left": [6],
                       "cuff_right": [9], "hem_rib": [33, 39], "hood_left": [12], "hood_right": [15],
                       "hood_lining": [21, 27], "lining": [42, 45, 18, 24]}
# женская на молнии («Parte_4_Materiais», id hoodie_zip_women_*): сетка крупная; капюшон из двух частей,
# рибана низа из трёх (спинка и две полочки)
# у неё же бегунок и ограничители молнии — отдельные сетки MatShape_* (zip_pull); ткань смята мелкими заломами —
# сглаживаем (SMOOTH_ITERS, края деталей не двигаются, чтобы швы не разошлись)
HOODIE_ZIP_WOMEN_TRIMS = "MatShape_"
SMOOTH_ITERS = 12
HOODIE_ZIP_WOMEN_MAP = {"front": [26, 21], "back": [4], "sleeve_left": [0], "sleeve_right": [2], "cuff_left": [6],
                        "cuff_right": [9], "hem_rib": [12, 23, 28], "hood_left": [15], "hood_right": [18],
                        "zip": [31, 34]}
NAMES = {"front": "Перед", "back": "Спинка", "sleeve_left": "Рукав левый", "sleeve_right": "Рукав правый",
         "neck": "Горловина", "hem_rib": "Рибана низа", "cuff_left": "Манжета левая", "cuff_right": "Манжета правая",
         "hood_left": "Капюшон левый", "hood_right": "Капюшон правый", "hood_center": "Средник капюшона",
         "hood_band": "Обтачка капюшона", "hood_lining": "Подкладка капюшона", "side_left": "Бочок левый",
         "side_right": "Бочок правый", "pocket": "Карман", "cord": "Шнурок", "zip": "Молния",
         "handle": "Ручки", "lining": "Подкладка", "zip_pull": "Бегунок молнии"}
PRINTABLE = {"front", "back", "sleeve_left", "sleeve_right", "hood_left", "hood_right"}
# детали без опорных точек и контура для редактора — только для 3D
RENDER_ONLY = {"zip_pull", "lining", "handle", "hood_center", "hood_band", "hood_lining", "side_left", "side_right", "pocket", "cord", "zip"}
REF_CHEST_HALF = 600.0  # образец — размер M


def read_gltf(path: Path):
    """То же из glTF CLO («gltf thick»): блоки — части сетки ткани Cloth_mesh по порядку (у каждой детали
    тоже три подряд: лицевая, изнанка, кромка). Строчки и фурнитура — отдельные сетки, их не берём.
    Положение и развёртка у вершины общие, поэтому FT = F."""
    g = json.loads(path.read_text(encoding="utf-8"))
    bins = {}

    def acc(i):
        a = g["accessors"][i]
        bv = g["bufferViews"][a["bufferView"]]
        if bv["buffer"] not in bins:
            bins[bv["buffer"]] = (path.parent / g["buffers"][bv["buffer"]]["uri"]).read_bytes()
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a["componentType"]]
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = bv.get("byteStride", 0)
        if stride and stride != n * np.dtype(dt).itemsize:
            raw = np.frombuffer(bins[bv["buffer"]], np.uint8, a["count"] * stride, off).reshape(-1, stride)
            return raw[:, :n * np.dtype(dt).itemsize].copy().view(dt).reshape(a["count"], n).squeeze()
        return np.frombuffer(bins[bv["buffer"]], dt, a["count"] * n, off).reshape(a["count"], n).squeeze()

    mi = next(i for i, m in enumerate(g["meshes"]) if m.get("name") == "Cloth_mesh")
    node = next(n for n in g["nodes"] if n.get("mesh") == mi)
    if any(k in node for k in ("matrix", "rotation", "scale", "translation")):
        raise SystemExit(f"{path}: у сетки ткани есть преобразование узла — не поддержано")
    V, VT, F, blk, base = [], [], [], [], 0
    for b, p in enumerate(g["meshes"][mi]["primitives"]):
        pos = acc(p["attributes"]["POSITION"]).astype(float)
        uv = acc(p["attributes"]["TEXCOORD_0"]).astype(float)
        idx = acc(p["indices"]).astype(np.int64).reshape(-1, 3)
        V.append(pos)
        VT.append(np.c_[uv[:, 0], 1 - uv[:, 1]])  # glTF: v вниз; как в OBJ — v вверх
        F.append(idx + base)
        blk.append(np.full(len(idx), b))
        base += len(pos)
    F = np.concatenate(F)
    return np.concatenate(V), np.concatenate(VT), F, F.copy(), np.concatenate(blk)


def read_trims(path: Path, prefix: str):
    """Фурнитура из glTF CLO: сетки с именем на prefix, в координатах модели (с преобразованиями узлов)."""
    g = json.loads(path.read_text(encoding="utf-8"))
    raw = (path.parent / g["buffers"][0]["uri"]).read_bytes()

    def acc(i):
        a = g["accessors"][i]
        bv = g["bufferViews"][a["bufferView"]]
        n = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a["componentType"]]
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(raw, dt, a["count"] * n, off).reshape(a["count"], n).astype(float)

    def local(n):
        if "matrix" in n:
            return np.array(n["matrix"]).reshape(4, 4).T
        x, y, z, w = n.get("rotation", [0, 0, 0, 1])
        R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        M = np.eye(4)
        M[:3, :3] = R * n.get("scale", [1, 1, 1])
        M[:3, 3] = n.get("translation", [0, 0, 0])
        return M

    parent = {c: i for i, n in enumerate(g["nodes"]) for c in n.get("children", [])}
    V, F, base = [], [], 0
    for i, n in enumerate(g["nodes"]):
        if "mesh" not in n or not g["meshes"][n["mesh"]].get("name", "").startswith(prefix):
            continue
        M, j = local(n), i
        while j in parent:
            j = parent[j]
            M = local(g["nodes"][j]) @ M
        for pr in g["meshes"][n["mesh"]]["primitives"]:
            P = acc(pr["attributes"]["POSITION"])
            V.append(P @ M[:3, :3].T + M[:3, 3])
            F.append(acc(pr["indices"]).astype(np.int64).reshape(-1, 3) + base)
            base += len(P)
    return (np.concatenate(V), np.concatenate(F)) if V else (None, None)


def smooth(P, faces, iters):
    """Сглаживание Таубина (без усадки); граничные вершины детали не двигаются."""
    from collections import Counter
    n = len(P)
    e = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    cnt = Counter(map(tuple, np.sort(e, 1).tolist()))
    border = np.zeros(n, bool)
    for (a, b), c in cnt.items():
        if c == 1:
            border[a] = border[b] = True
    und = np.unique(np.sort(e, 1), axis=0)
    deg = np.bincount(und.ravel(), minlength=n).astype(float)
    free = ~border & (deg > 0)
    for _ in range(iters):
        for lam in (0.5, -0.53):
            acc = np.zeros_like(P)
            np.add.at(acc, und[:, 0], P[und[:, 1]])
            np.add.at(acc, und[:, 1], P[und[:, 0]])
            avg = acc / np.maximum(deg, 1)[:, None]
            P[free] += lam * (avg[free] - P[free])
    return P


def read_obj(path: Path):
    """Вершины, развёртка и треугольники с номером блока (usemtl). Файл .gltf — через read_gltf."""
    if path.suffix == ".gltf":
        return read_gltf(path)
    cache = path.with_suffix(".npz")
    if cache.exists() and cache.stat().st_mtime > path.stat().st_mtime:
        d = np.load(cache)
        return d["V"], d["VT"], d["F"], d["FT"], d["blk"]
    V, VT, F, FT, blk = [], [], [], [], []
    cur = -1
    with path.open() as fh:
        for line in fh:
            c = line[:2]
            if c == "v ":
                V.append(line[2:].split()[:3])
            elif c == "vt":
                VT.append(line[3:].split()[:2])
            elif c == "f ":
                ps = line[2:].split()
                vi = [int(x.split("/")[0]) for x in ps]
                ti = [int(x.split("/")[1]) for x in ps]
                for k in range(1, len(ps) - 1):
                    F.append((vi[0], vi[k], vi[k + 1]))
                    FT.append((ti[0], ti[k], ti[k + 1]))
                    blk.append(cur)
            elif line.startswith("usemtl"):
                cur += 1
    out = dict(V=np.array(V, float), VT=np.array(VT, float), F=np.array(F) - 1, FT=np.array(FT) - 1,
               blk=np.array(blk))
    np.savez(cache, **out)
    return out["V"], out["VT"], out["F"], out["FT"], out["blk"]


def boundary_loop(faces):
    """Самый длинный граничный контур сетки (индексы вершин по порядку)."""
    from collections import Counter, defaultdict
    cnt = Counter()
    for a, b, c in faces:
        for e in ((a, b), (b, c), (c, a)):
            cnt[tuple(sorted(e))] += 1
    nb = defaultdict(list)
    for (a, b), n in cnt.items():
        if n == 1:
            nb[a].append(b)
            nb[b].append(a)
    seen, best = set(), []
    for s in nb:
        if s in seen:
            continue
        loop, prev, v = [s], None, s
        seen.add(s)
        while True:
            nxt = [x for x in nb[v] if x != prev and x not in seen]
            if not nxt:
                break
            prev, v = v, nxt[0]
            seen.add(v)
            loop.append(v)
        if len(loop) > len(best):
            best = loop
    return best


def resample(pts, step):
    pts = np.vstack([pts, pts[:1]])
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.r_[0, np.cumsum(seg)]
    n = max(8, int(s[-1] / step))
    t = np.linspace(0, s[-1], n, endpoint=False)
    return np.c_[np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])]


def upright(V, VT, F, FT, blk, front_ids):
    """Повернуть модель так, чтобы деталь переда смотрела на +z, а верх выкройки был вверху (+y).
    Нормаль — средняя по лицевой стороне переда; «вверх» — направление роста v развёртки на переде."""
    sel = np.isin(blk, front_ids)
    f = F[sel]
    n = np.cross(V[f[:, 1]] - V[f[:, 0]], V[f[:, 2]] - V[f[:, 0]]).sum(0)
    z = n / np.linalg.norm(n)
    vi = np.unique(f)
    vt = np.unique(FT[sel])
    # у glTF FT = F: точка развёртки вершины — та же строка
    A = np.c_[V[vi], np.ones(len(vi))]
    up = np.linalg.lstsq(A, VT[vt if len(vt) == len(vi) else vi, 1], rcond=None)[0][:3]
    y = up - z * (up @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    c = V[vi].mean(0)
    return (V - c) @ np.stack([x, y, z]).T


def join_halves(loops, w_left_uv, mm_per_uv):
    """Контур переда из двух половин, стоящих рядом: у левой (в выкройке) половины убираем край у молнии
    (справа), у правой — слева, и соединяем. Обе петли — в одном направлении обхода."""
    xm = w_left_uv * mm_per_uv

    def oriented(p):  # по часовой на экране (y вниз) — площадь по формуле шнурования > 0
        a = np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
        return p if a > 0 else p[::-1]

    def chain(p, on_zip):  # самая длинная (по кругу) цепочка точек не на краю у молнии
        keep = ~on_zip(p)
        n, best, start = len(p), (0, 0), None
        k = int(np.argmin(keep)) if not keep.all() else 0  # начинаем с точки у молнии
        run = 0
        for j in range(1, n + 1):
            i = (k + j) % n
            if keep[i]:
                run += 1
                if run > best[0]:
                    best = (run, i)
            else:
                run = 0
        ln, end = best
        return p[[(end - ln + 1 + t) % n for t in range(ln)]]

    a = chain(oriented(loops[0]), lambda p: p[:, 0] > xm - 1.5)
    b = chain(oriented(loops[1]), lambda p: p[:, 0] < xm + 1.5)
    return np.vstack([a, b])


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    obj, gid, chest_half, out_glb, out_json = Path(argv[0]), argv[1], float(argv[2]), Path(argv[3]), Path(argv[4])
    product = next((p for p in ("hoodie_zip", "hoodie_oversize", "hoodie", "sweatshirt", "bag") if gid.startswith(p + "_")), "tshirt")
    kind = "unisex" if product == "bag" else "women" if gid.removeprefix(product + "_").startswith("women") else "men"
    # женская толстовка — свободного кроя
    fit = ("regular" if product == "bag" else "oversize" if kind == "men" or product in ("hoodie", "hoodie_oversize")
           else "fitted")
    hoodie = HOODIE_WOMEN_MAP if kind == "women" else HOODIE_MAP
    pmap = dict({"sweatshirt": DEFAULT_MAP, "hoodie": hoodie, "bag": BAG_MAP,
                 "hoodie_zip": HOODIE_ZIP_WOMEN_MAP if kind == "women" else HOODIE_ZIP_MAP,
                 "hoodie_oversize": HOODIE_OVERSIZE_MAP}.get(product)
                or (WTSHIRT_MAP if kind == "women" else TSHIRT_MAP))
    if "--map" in argv:
        pmap = {k: [int(x) for x in v.split("+")] for k, v in
                (kv.split("=") for kv in argv[argv.index("--map") + 1].split(","))}
    V, VT, F, FT, blk = read_obj(obj)
    if product == "bag":
        V = upright(V, VT, F, FT, blk, pmap["front"])

    # масштаб выкройки: мм на единицу развёртки — по ширине груди переда; мм на единицу 3D — через отношение длин
    sel = lambda ids: np.isin(blk, ids)
    fr = sel(pmap["front"])
    u_front = VT[np.unique(FT[fr])]
    k = chest_half / REF_CHEST_HALF
    # ширина груди — ширина переда на 35% высоты от верха (у спущенного плеча верх детали шире груди)
    def chest_of(ids, level=0.35):  # ширина детали на доле высоты от верха (по каждой части отдельно, сумма)
        w = 0.0
        for b in ids:
            u = VT[np.unique(FT[blk == b])]
            band = u[np.abs(u[:, 1] - (u[:, 1].max() - level * np.ptp(u[:, 1]))) < 0.004]
            w += np.ptp(band[:, 0])
        return w

    if product.startswith("hoodie"):
        # у толстовок рукав втачной, пройма глубокая (до ~45% высоты): ширина корпуса — ниже проймы, на 55%;
        # перед и спинка разной ширины, у обычной ещё бочка — полуобхват по всем деталям корпуса
        sides = [np.ptp(VT[np.unique(FT[blk == b])][:, 0]) for b in pmap.get("side_left", []) + pmap.get("side_right", [])]
        chest_uv = (chest_of(pmap["front"], 0.55) + chest_of(pmap["back"], 0.55) + sum(sides)) / 2
    elif product == "sweatshirt":
        chest_uv = chest_of(pmap["front"])
    else:
        # у футболки плечо не спущено: грудь — наибольшая ширина переда от подмышки до подмышки (30–50% высоты)
        top_v, h_v = u_front[:, 1].max(), np.ptp(u_front[:, 1])
        chest_uv = max(np.ptp(b[:, 0]) for f in np.linspace(0.30, 0.50, 41)
                       if len(b := u_front[np.abs(u_front[:, 1] - (top_v - f * h_v)) < 0.003]) > 2)
    mm_per_uv = REF_CHEST_HALF / chest_uv * k
    allp = sel(sum(pmap.values(), []))  # строчки (нитки) без развёртки в счёт не идут
    e3 = np.linalg.norm(V[F[allp, 0]] - V[F[allp, 1]], axis=1)
    e2 = np.linalg.norm(VT[FT[allp, 0]] - VT[FT[allp, 1]], axis=1)
    ok = e2 > 1e-9
    uv_per_3d = np.median(e2[ok] / np.maximum(e3[ok], 1e-12))
    if product == "bag":  # размер как у образца (единицы glTF CLO — см)
        mm_per_uv = 10 / uv_per_3d
    m_per_unit = mm_per_uv * uv_per_3d / 1000

    # положение: центр по x и глубине — по корпусу, верх плеч корпуса — y = 0 (как у остальных моделей)
    body = V[np.unique(F[sel(pmap["front"] + pmap["back"])])]
    cx, cz, top = (body[:, 0].min() + body[:, 0].max()) / 2, (body[:, 2].min() + body[:, 2].max()) / 2, body[:, 1].max()

    def to_blender(P):  # OBJ: y вверх, перед смотрит в +z → Blender: z вверх, перед в −y
        P = (P - [cx, top, cz]) * m_per_unit
        return np.c_[P[:, 0], -P[:, 2], P[:, 1]]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    pieces = []
    for pid, blocks in pmap.items():
        fs, ts = F[sel(blocks)], FT[sel(blocks)]
        bsel = blk[sel(blocks)]
        # вершины детали — уникальные пары (вершина, точка развёртки)
        pairs = np.stack([fs.ravel(), ts.ravel()], 1)
        uniq, inv = np.unique(pairs, axis=0, return_inverse=True)
        faces = inv.reshape(-1, 3)
        P = to_blender(V[uniq[:, 0]])
        if product == "hoodie_zip" and kind == "women":
            P = smooth(P, faces, SMOOTH_ITERS)
        UV = VT[uniq[:, 1]].copy()
        # каждая часть детали (у горловины их две) раскладывается в свой участок выкройки по ширине
        parts = []
        for b in blocks:
            vi = np.unique(faces[bsel == b])
            lo, hi = UV[vi].min(0), UV[vi].max(0)
            parts.append((vi, lo, hi))
        W = sum((hi[0] - lo[0]) for _, lo, hi in parts) * mm_per_uv
        H = max((hi[1] - lo[1]) for _, lo, hi in parts) * mm_per_uv
        XY = np.zeros((len(UV), 2))  # мм от левого верхнего угла габарита, y вниз
        x0 = 0.0
        for vi, lo, hi in parts:
            XY[vi, 0] = x0 + (UV[vi, 0] - lo[0]) * mm_per_uv
            XY[vi, 1] = (hi[1] - UV[vi, 1]) * mm_per_uv
            x0 += (hi[0] - lo[0]) * mm_per_uv

        me = bpy.data.meshes.new(pid)
        me.from_pydata(P.tolist(), [], faces.tolist())
        uvl = me.uv_layers.new(name="UVMap")
        loops_v = np.empty(len(me.loops), int)
        me.loops.foreach_get("vertex_index", loops_v)
        uvs = np.c_[XY[loops_v, 0] / W, 1 - XY[loops_v, 1] / H]
        uvl.data.foreach_set("uv", uvs.ravel())
        for p in me.polygons:
            p.use_smooth = True
        me.update()
        mat = bpy.data.materials.new(pid)
        mat.use_nodes = True
        me.materials.append(mat)
        ob = bpy.data.objects.new(pid, me)
        scene.collection.objects.link(ob)

        # контур детали для редактора
        if len(blocks) == 1:
            loop = boundary_loop(faces.tolist())
            outline = resample(XY[loop], 4.0)
        elif pid == "front":
            outline = join_halves([resample(XY[boundary_loop(faces[bsel == b].tolist())], 4.0) for b in blocks],
                                  parts[0][2][0] - parts[0][1][0], mm_per_uv)
        else:
            outline = np.array([[0, 0], [W, 0], [W, H], [0, H]])
        # опорные точки: горловина (низ выреза по центру) у переда и спинки, верх оката у рукава
        lm = {}
        if (pid.startswith("hood_") or product == "bag") and pid in PRINTABLE:
            lm["pieceTop"] = [round(W / 2, 1), 0.0]  # отступы на капюшоне — от верха детали и от её середины
        elif pid in ("front", "back"):
            c = W / 2
            near = outline[np.abs(outline[:, 0] - c) < 6]
            lm["neckCenter"] = [round(c, 1), round(float(near[:, 1].min()), 1)]
        elif pid.startswith("sleeve"):
            i = int(np.argmin(outline[:, 1]))
            top_pts = outline[outline[:, 1] < outline[i, 1] + 3]
            c = float(np.median(top_pts[:, 0]))
            bot = outline[np.abs(outline[:, 0] - c) < 6]
            lm["capTop"] = [round(c, 1), round(float(outline[:, 1].min()), 1)]
            lm["cuffCenter"] = [round(c, 1), round(float(bot[:, 1].max()), 1)]
        if pid in RENDER_ONLY:
            outline, lm = np.array([[0, 0], [W, 0], [W, H], [0, H]]), {}
        pieces.append({"id": pid, "name": NAMES[pid], "material": pid, "printable": pid in PRINTABLE,
                       "widthMm": round(W, 1), "heightMm": round(H, 1),
                       "outline": [[round(float(x), 1), round(float(y), 1)] for x, y in outline],
                       "landmarks": lm, "patternOrigin": [0, 0]})
        print(f"{pid}: {W:.0f}×{H:.0f} мм, {len(P)} вершин, {len(faces)} треугольников")

    if product == "hoodie_zip" and kind == "women":
        tv, tf = read_trims(obj, HOODIE_ZIP_WOMEN_TRIMS)
        if tv is not None:
            me = bpy.data.meshes.new("zip_pull")
            me.from_pydata(to_blender(tv).tolist(), [], tf.tolist())
            for poly in me.polygons:
                poly.use_smooth = True
            me.update()
            mat = bpy.data.materials.new("zip_pull")
            mat.use_nodes = True
            me.materials.append(mat)
            scene.collection.objects.link(bpy.data.objects.new("zip_pull", me))
            pieces.append({"id": "zip_pull", "name": NAMES["zip_pull"], "material": "zip_pull", "printable": False,
                           "widthMm": 10, "heightMm": 10, "outline": [[0, 0], [10, 0], [10, 10], [0, 10]],
                           "landmarks": {}, "patternOrigin": [0, 0]})
            print(f"zip_pull: {len(tv)} вершин")

    pc = {p["id"]: p for p in pieces}
    if product == "bag":
        fr = pc["front"]
        meas = {"kind": kind, "product": product, "size": "M", "fit": fit, "source": "clo",
                "comment": "Модель и выкройки — из образца CLO (tools/garment/clo_import.py), размер как у образца.",
                "chestHalf": fr["widthMm"], "sleeveBicepHalf": 0, "widthMm": fr["widthMm"], "heightMm": fr["heightMm"]}
        write_out(kind, product, fit, meas, pieces, out_json, out_glb, m_per_unit)
        return
    sl = pc["sleeve_left"]
    meas = {"kind": kind, "product": product, "size": gid.split("_")[-1].upper(), "fit": fit,
            "comment": "Модель и выкройки — из образца CLO (tools/garment/clo_import.py), размер M; "
                       "остальные размеры — пропорционально по полуобхвату груди.",
            "source": "clo", "chestHalf": chest_half, "bodyLength": pc["front"]["heightMm"],
            "sleeveLength": round(sl["landmarks"]["cuffCenter"][1] - sl["landmarks"]["capTop"][1], 1),
            "sleeveBicepHalf": round(sl["widthMm"] / 2, 1)}
    if "cuff_left" in pc:
        meas |= {"cuffLength": pc["cuff_left"]["widthMm"], "cuffHeight": pc["cuff_left"]["heightMm"]}
    if "hem_rib" in pc:
        meas |= {"hemRibLength": pc["hem_rib"]["widthMm"], "hemRibHeight": pc["hem_rib"]["heightMm"]}
    if "neck" in pc:
        # рибана в два слоя (4 блока: две части × 2 слоя) — длина по одному слою
        layers = 2 if len(pmap["neck"]) == 4 else 1
        meas |= {"neckRibLength": round(pc["neck"]["widthMm"] / layers, 1), "neckRibHeight": pc["neck"]["heightMm"]}
    write_out(kind, product, fit, meas, pieces, out_json, out_glb, m_per_unit)


def write_out(kind, product, fit, meas, pieces, out_json, out_glb, m_per_unit):
    cfg = {"kind": kind, "product": product, "size": meas["size"], "fit": fit, "units": "mm",
           "comment": "Сгенерировано tools/garment/clo_import.py. Координаты в мм от левого верхнего угла габарита "
                      "детали; ось y вниз.",
           "measurements": meas, "pieces": pieces}
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")

    bpy.ops.object.select_all(action="SELECT")
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out_glb), export_format="GLB", use_selection=True, export_yup=True,
                              export_texcoords=True, export_normals=True, export_materials="EXPORT")
    print("GLB:", out_glb, f"{out_glb.stat().st_size / 1024:.0f} КБ; м на единицу OBJ {m_per_unit:.3f}")


if __name__ == "__main__":
    main()
