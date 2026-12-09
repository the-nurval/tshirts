"""Сборка 3D-модели футболки из выкройки (Blender как Python-модуль, bpy).

Запуск:
  /opt/bpyenv/bin/python tools/garment/build_model.py tools/garment/measurements/m.json public/models/tshirt_m.glb [--preview DIR]

Шаги:
  1. Детали выкройки (мм) триангулируются; точки на швах расставляются одинаково у парных краёв.
  2. Детали обёртываются вокруг невидимого манекена, парные края соединяются «швейными» рёбрами.
  3. Симуляция ткани (Blender Cloth) сшивает и драпирует футболку.
  4. Швы свариваются, добавляется бейка горловины, UV = плоские координаты детали.
  5. Экспорт GLB (один меш, материал на каждую деталь), отчёт об искажениях, превью-рендеры.
"""
from __future__ import annotations

import json
import math
import os
import sys
from pathlib import Path

import bpy  # noqa: I001  (bpy должен импортироваться до bmesh)
import bmesh
import numpy as np
import triangle as tri
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P  # noqa: E402

SPACING = float(os.environ.get("SPACING", 8.0))  # мм, шаг сетки ткани (мельче — меньше острых заломов)
MM = 0.001
Z0 = 0.02               # высота линии плеча выкройки (y=0) над основанием шеи манекена, м

# Профили тела (манекена) по крою. Ширины колец (a — полуширина, b — полуглубина, м) и положение рук
# масштабируются по ширине изделия относительно базового размера M (ref_chest).
BODY_PROFILES = {
    "oversize": dict(
        ref_chest=580,
        rings=[(0.04, .048, .044), (0.0, .055, .050), (-0.015, .10, .075), (-0.035, .16, .095),
               (-0.06, .195, .105), (-0.10, .20, .115), (-0.16, .185, .125), (-0.26, .175, .125),
               (-0.45, .155, .110), (-0.65, .165, .115), (-0.95, .165, .115)],
        interpolate=False, bust=None, ring_exp=2.6, sewing_force=6,
        # рука отведена на 60° от вертикали: при меньшем угле окат собирается гребнем у проймы
        arm_angle=60, sleeve_axis=(0.186, -0.088), arm_joint=(0.17, -0.09),
        arm_radii=(0.05, 0.042), shoulder_r=0.055, wrap_b=0.15,
    ),
    "fitted": dict(
        ref_chest=450,
        # Обхваты колец подобраны под мерки изделия M с небольшим запасом (грудь ~860, талия ~770, бёдра ~855 мм
        # против 900/820/880 у футболки) — ткань ложится по фигуре, и женский силуэт виден.
        rings=[(0.04, .040, .036), (0.0, .046, .042), (-0.015, .072, .056), (-0.03, .125, .070),
               (-0.05, .158, .080), (-0.08, .163, .086), (-0.13, .149, .091), (-0.20, .148, .095),
               (-0.28, .142, .088), (-0.38, .142, .095), (-0.50, .150, .102), (-0.62, .156, .107),
               (-0.85, .156, .107)],
        ring_exp=2.3, sewing_force=10,
        interpolate=True,
        # грудь: выпуклость спереди (y < 0), м
        bust=dict(z=-0.19, x=0.085, amp=0.042, sz=0.07, sx=0.065),
        arm_angle=55, sleeve_axis=(0.162, -0.07), arm_joint=(0.15, -0.076),
        arm_radii=(0.04, 0.034), shoulder_r=0.043, wrap_b=0.12,
        body_grow=True,  # для тела из файла: впритык — в начале тело сужено (см. build_body_mannequin)
    ),
}
PROFILE = dict(BODY_PROFILES["oversize"], scale=1.0)  # задаётся в main() по мерке
SIM_FRAMES = int(os.environ.get("SIM_FRAMES", 220))  # 160 мало: у женской XS не успевал сойтись шов под рукавом
SMOOTH_ITERS = int(os.environ.get("SMOOTH_ITERS", 30))   # сглаживание формы
SHADE_ITERS = int(os.environ.get("SHADE_ITERS", 80))     # доп. сглаживание только для освещения
SEAM_ITERS = int(os.environ.get("SEAM_ITERS", 120))        # доп. сглаживание полосы вдоль швов (заломы от сшивания)
SEAM_RINGS = int(os.environ.get("SEAM_RINGS", 8))
SEAM_TANGENT = os.environ.get("SEAM_TANGENT", "1") == "1"  # у швов сглаживать и вдоль поверхности (растягивает принт у швов)
JUNCTION_ITERS = int(os.environ.get("JUNCTION_ITERS", 0))  # узлы, где сходятся 3+ края (верх проймы, подмышка)
JUNCTION_RINGS = int(os.environ.get("JUNCTION_RINGS", 5))        # ширина этой полосы, рёбер сетки по обе стороны шва

# Тело-манекен из файла (npz: verts, faces, joint, arm_angle — см. tools/garment/bodies/README.md).
# Без BODY — прежний манекен из колец и конусов.
BODY = os.environ.get("BODY")
SEW_EXTRA = float(os.environ.get("SEW_EXTRA", 0))      # шьём с рукой выше на столько градусов, потом опускаем
POSE_FRAMES = (60, 130)                                  # кадры, за которые рука опускается до итогового угла
SHRINK_MIN = float(os.environ.get("SHRINK_MIN", 0.75))  # нижняя граница сужения тела в начале
BACK_FILL = os.environ.get("BACK_FILL", "0") == "1"  # заполнить прогиб поясницы (женское тело)
GIRTH_EASE = float(os.environ.get("GIRTH_EASE", 0))  # 0 — не подгонять; 0.96 — обхват тела (грудь, талия, бёдра) ≤ 96% изделия
WRIST_R = float(os.environ.get("WRIST_R", 0.03))  # наибольший радиус «запястья» под манжетой свитшота, м
HIP_EASE = float(os.environ.get("HIP_EASE", 0))  # запас у низа изделия (0 — как GIRTH_EASE): меньше — бёдра не держат низ, нет складки над ними
BACK_FLAT = os.environ.get("BACK_FLAT", "0") == "1"  # спина по лопаткам, без выступающих ягодиц (женское тело)
SETTLE_FRAMES = int(os.environ.get("SETTLE_FRAMES", 0))  # «успокоение» в конце: растёт сопротивление воздуха
CRINKLE_ITERS = int(os.environ.get("CRINKLE_ITERS", 0))  # точечное разглаживание мест с острыми заломами
CRINKLE_RINGS = int(os.environ.get("CRINKLE_RINGS", 4))

PIECES = ["front", "back", "sleeve_left", "sleeve_right", "neck"]
RIB_PIECES = ["hem_rib", "cuff_left", "cuff_right"]  # у свитшота: рибана низа и манжеты (симулируются вместе с изделием)

# Ткань по изделию: футер свитшота тяжелее и жёстче кулирки футболки
PRODUCTS = {
    "tshirt": dict(mass=0.15, bending=200, ref_chest=None),
    "sweatshirt": dict(mass=0.3, bending=450, ref_chest={"oversize": 600, "fitted": 480}),
}


# ---------------------------------------------------------------- выкройка → сетки

def orient(seg_pts):
    """Шов начинается с конца с меньшим y (при равенстве — с меньшим |x|)."""
    a, b = seg_pts[0], seg_pts[-1]
    key = lambda p: (round(p[1], 6), round(abs(p[0]), 6))
    return key(a) <= key(b)


def mesh_piece(segs, counts=None):
    """Триангуляция детали. Возвращает вершины (мм), треугольники и индексы точек каждого сегмента.
    counts — число интервалов для отдельных сегментов (у рибаны край должен совпадать по точкам с изделием)."""
    boundary = []
    seg_idx = {}
    for name, pts in segs:
        n = (counts or {}).get(name) or max(2, round(P.polylen(pts) / SPACING))
        rs = P.resample(pts, n)
        start = len(boundary)
        boundary.extend(rs[:-1])
        seg_idx[name] = list(range(start, start + n)) + [start + n]
    total = len(boundary)
    for name in seg_idx:  # последний индекс последнего сегмента замыкается на 0
        seg_idx[name] = [i % total for i in seg_idx[name]]
    edges = [(i, (i + 1) % total) for i in range(total)]
    area = SPACING ** 2 * math.sqrt(3) / 4
    t = tri.triangulate({"vertices": np.array(boundary), "segments": np.array(edges)},
                        f"pq30Ya{area:.3f}")
    verts = t["vertices"]
    assert np.allclose(verts[:total], np.array(boundary)), "triangle изменил граничные точки"
    oriented = {}
    for name, pts in segs:
        idx = seg_idx[name]
        oriented[name] = idx if (counts is not None or orient(pts)) else list(reversed(idx))
    return verts, t["triangles"], oriented


# ---------------------------------------------------------------- начальная раскладка вокруг манекена

class EllipseWrap:
    """Обёртка детали корпуса вокруг эллиптического цилиндра: x выкройки = длина дуги."""

    def __init__(self, quarter_len_m, b):
        lo, hi = b, 0.6
        for _ in range(60):
            a = (lo + hi) / 2
            if self._quarter(a, b) < quarter_len_m:
                lo = a
            else:
                hi = a
        self.a, self.b = (lo + hi) / 2, b
        phis = np.linspace(-math.pi, math.pi, 4001)
        pts = np.stack([self.a * np.sin(phis), -self.b * np.cos(phis)], 1)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        self.phis, self.s = phis, d - d[2000]

    @staticmethod
    def _quarter(a, b):
        phis = np.linspace(0, math.pi / 2, 2001)
        pts = np.stack([a * np.sin(phis), -b * np.cos(phis)], 1)
        return np.linalg.norm(np.diff(pts, axis=0), axis=1).sum()

    def place(self, x_mm, y_mm, back):
        phi = np.interp(x_mm * MM, self.s, self.phis)
        X, Y = self.a * math.sin(phi), -self.b * math.cos(phi)
        if back:
            X, Y = -X, -Y
        return (X, Y, Z0 - y_mm * MM)


def sleeve_frame(sgn):
    ang = math.radians(PROFILE["arm_angle"])
    a = Vector((sgn * math.sin(ang), 0, -math.cos(ang)))
    u = Vector((sgn * math.cos(ang), 0, math.sin(ang)))
    # t выбирается так, чтобы лицевая сторона выкройки смотрела наружу (без зеркального отражения)
    t = Vector((0, 1, 0))
    if t.cross(a).dot(u) > 0:
        t = -t
    sx, sz = PROFILE["sleeve_axis"]
    s = Vector((sgn * sx * PROFILE["scale"], PROFILE.get("arm_y", 0.0), sz))
    return s, a, u, t


def place_sleeve(x_mm, y_mm, sgn, radius_mm):
    s, a, u, t = sleeve_frame(sgn)
    th = x_mm / radius_mm
    p = s + a * (y_mm * MM) + (u * math.cos(th) + t * math.sin(th)) * (radius_mm * MM)
    return tuple(p)


# ---------------------------------------------------------------- манекен (только для столкновений)

def superellipse_ring(z, a, b, n=48, e=2.6):
    pts = []
    for i in range(n):
        th = 2 * math.pi * i / n
        c, s = math.cos(th), math.sin(th)
        x = a * math.copysign(abs(c) ** (2 / e), c)
        y = b * math.copysign(abs(s) ** (2 / e), s)
        pts.append((x, y, z))
    return pts


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def pose_body(V, joint, native, target, weights=False):
    """Поворот обеих рук вокруг плечевого сустава до угла target (от вертикали, градусы).
    Вес поворота плавно растёт от бока туловища к руке — плечо и подмышка деформируются без изломов."""
    out = V.copy()
    jx, jz = joint
    for sgn in (1, -1):
        lat = sgn * (V[:, 0] - sgn * jx)
        down = -(V[:, 2] - jz)
        phi = np.degrees(np.arctan2(lat, down))
        w = smoothstep(native / 2 - 12, native / 2 + 12, phi) * (1 - smoothstep(120, 170, phi))
        w = np.where(V[:, 0] * sgn > 0, w, 0.0)
        th = np.radians((target - native) * w)
        l2 = lat * np.cos(th) + down * np.sin(th)
        d2 = down * np.cos(th) - lat * np.sin(th)
        m = w > 0
        out[m, 0] = sgn * jx + sgn * l2[m]
        out[m, 2] = jz - d2[m]
        warm = w if sgn == 1 else np.maximum(warm, w)
    return (out, warm) if weights else out


def flatten_back(V):
    """Спина как у манекена-формы: ниже лопаток тело выступает назад не дальше лопаток (ягодицы «срезаны»).
    Иначе низ облегающего изделия садится на ягодицы и над ними подворачивается складкой."""
    blades = (V[:, 2] < -0.03) & (V[:, 2] > -0.25) & (np.abs(V[:, 0]) < 0.1)
    cap = float(V[blades, 1].max())
    below = smoothstep(-0.2, -0.3, V[:, 2])  # плавно — от лопаток к пояснице
    over = np.maximum(V[:, 1] - cap, 0.0)
    out = V.copy()
    out[:, 1] -= over * below
    print(f"спина выровнена по лопаткам: ягодицы срезаны до {over[below > 0.5].max() * 1000:.0f} мм")
    return out


def fill_back_hollow(V):
    """Заполнить прогиб поясницы: спина от лопаток до ягодиц — по выпуклой огибающей профиля.
    Иначе облегающая ткань провисает в прогиб и собирается складкой над ягодицами (как у манекена-формы)."""
    zs = np.arange(0.0, -0.8, -0.01)
    prof = np.array([V[(np.abs(V[:, 2] - z) < 0.008) & (np.abs(V[:, 0]) < 0.1), 1].max(initial=0.0) for z in zs])
    hull = prof.copy()  # верхняя выпуклая огибающая (z убывает)
    for i in range(len(zs)):
        for j in range(i + 2, len(zs)):
            t = (zs[i + 1:j] - zs[i]) / (zs[j] - zs[i])
            line = prof[i] + (prof[j] - prof[i]) * t
            hull[i + 1:j] = np.maximum(hull[i + 1:j], line)
    delta = np.interp(-V[:, 2], -zs, hull - prof)
    pz = np.interp(-V[:, 2], -zs, np.maximum(prof, 1e-3))
    w = np.clip(V[:, 1] / pz, 0.0, 1.0) ** 2
    out = V.copy()
    out[:, 1] += delta * w
    print(f"прогиб поясницы заполнен: до {delta.max() * 1000:.0f} мм")
    return out


def slice_girth(P):
    """Обхват среза (точки x, y) — длина выпуклой оболочки (ткань огибает тело, во впадины не заходит)."""
    pts = sorted(map(tuple, np.round(P, 6)))

    def half(seq):
        h = []
        for q in seq:
            while len(h) >= 2 and (h[-1][0] - h[-2][0]) * (q[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0]) <= 0:
                h.pop()
            h.append(q)
        return h

    hull = np.array(half(pts)[:-1] + half(pts[::-1])[:-1])
    return float(np.linalg.norm(np.roll(hull, -1, 0) - hull, axis=1).sum()), P.mean(0)


def fit_girth(V, jx, jz, angle, girth):
    """Тело не шире изделия от подмышек вниз: обхват ≤ GIRTH_EASE от обхвата изделия на этой высоте.
    Иначе низ изделия садится на бёдра (ткань почти не тянется) и выше собирается складками."""
    zs, gz = girth
    _, warm = pose_body(V, (jx, jz), angle, angle, weights=True)
    torso = warm < 0.5
    f = np.ones(len(V))
    cx = np.zeros((len(V), 2))
    heights = np.arange(zs[0], zs[-1] - 0.011, -0.01)  # ниже низа изделия — ноги, их не трогаем
    fac, cen = [], []
    for z in heights:
        s = torso & (np.abs(V[:, 2] - z) < 0.006) & (np.abs(V[:, 0]) < 0.25)
        if s.sum() < 12:
            fac.append(1.0); cen.append((0.0, 0.0)); continue
        g, c = slice_girth(V[s, :2])
        ease = np.interp(-z, -np.asarray(zs), [GIRTH_EASE] * (len(zs) - 1) + [HIP_EASE or GIRTH_EASE])
        target = np.interp(-z, -np.asarray(zs), np.asarray(gz)) * ease
        fac.append(min(1.0, target / g)); cen.append(c)
    fac, cen = np.array(fac), np.array(cen)
    zi = -V[:, 2]
    f = np.interp(zi, -heights, fac)
    cx[:, 0] = np.interp(zi, -heights, cen[:, 0]); cx[:, 1] = np.interp(zi, -heights, cen[:, 1])
    w = torso * smoothstep(zs[0] + 0.08, zs[0], V[:, 2])  # выше подмышек тело не трогаем, переход плавный
    k = 1 - (1 - f) * w
    out = V.copy()
    out[:, :2] = cx + (V[:, :2] - cx) * k[:, None]
    print(f"тело подогнано по обхвату к изделию: сужение до {fac.min():.2f}")
    return out


def straighten_forearms(V, jx, jz, angle):
    """Выпрямить руку в локте: у части тел предплечье согнуто вперёд, а длинный рукав раскладывается прямо
    по оси плеча — рука выходит из рукава у локтя и рукав закручивается. Предплечье поворачиваем вокруг локтя
    так, чтобы оно шло по оси рукава (поворот плавно нарастает через локоть — без излома, за который цеплялся бы рукав)."""
    _, warm = pose_body(V, (jx, jz), angle, angle, weights=True)
    out = V.copy()
    na = math.radians(angle)
    for sgn in (1, -1):
        a = np.array([sgn * math.sin(na), 0, -math.cos(na)])
        j = np.array([sgn * jx, 0, jz])
        r = V - j
        t = r @ a
        arm = (warm > 0.5) & (V[:, 0] * sgn > 0)  # вся рука с кистью (кончик предплечья далеко от оси)

        def ring(tt):
            sel = arm & (np.abs(t - tt) < 0.01)
            return V[sel].mean(0) if sel.sum() >= 5 else None

        c1, e, c2 = ring(0.12), ring(0.24), ring(0.38)
        if c1 is None or e is None or c2 is None:
            continue
        u = a  # предплечье — точно по оси, по которой раскладывается рукав
        f = (c2 - e) / np.linalg.norm(c2 - e)
        ang = math.acos(float(np.clip(u @ f, -1, 1)))
        if ang < math.radians(15):  # почти прямая рука (аватар CLO) — не трогаем
            continue
        k = np.cross(f, u); k /= np.linalg.norm(k)
        w = smoothstep(0.14, 0.34, t) * arm  # широкая зона — локоть без излома
        for i in np.nonzero(w > 0)[0]:
            th = ang * w[i]
            v = V[i] - e
            out[i] = e + v * math.cos(th) + np.cross(k, v) * math.sin(th) + k * (k @ v) * (1 - math.cos(th))
        print(f"рука {'левая' if sgn > 0 else 'правая'}: выпрямлена в локте на {math.degrees(ang):.0f}°")
    return out


def build_body_mannequin(sew_angle, final_angle, wrap, rib=None, girth=None):
    """Манекен из файла тела: масштаб по ширине как у старого манекена, руки — под углом шитья,
    ключ формы final опускает их до итогового угла за кадры POSE_FRAMES."""
    k = PROFILE["scale"]
    d = np.load(BODY, allow_pickle=True)
    V = d["verts"].astype(float) * np.array([k, k, 1.0])
    jx, jz = float(d["joint"][0]) * k, float(d["joint"][1])
    native = math.degrees(math.atan(k * math.tan(math.radians(float(d["arm_angle"])))))
    faces = [list(map(int, f)) for f in d["faces"]]
    if BACK_FILL:
        V = fill_back_hollow(V)
    if BACK_FLAT:
        V = flatten_back(V)
    if girth is not None:
        V = fit_girth(V, jx, jz, float(d["arm_angle"]), girth)
    if PROFILE.get("cut_hands"):
        V = straighten_forearms(V, jx, jz, float(d["arm_angle"]))
    me = bpy.data.meshes.new("Mannequin")
    sew, warm = pose_body(V, (jx, jz), native, sew_angle, weights=True)
    # Приталенная одежда почти впритык: в начальной раскладке тело (грудь, бёдра) торчало бы сквозь ткань,
    # и ткань цеплялась бы. Поэтому туловище в начале сужено и плавно «вырастает», пока ткань садится.
    torso = (1 - warm) * smoothstep(0.0, -0.06, V[:, 2])  # руки и голова не сужаются
    sel = (torso > 0.5) & (V[:, 2] > -0.75) & (np.abs(sew[:, 0]) < wrap.a * 0.8)
    ell = (sew[sel, 0] / wrap.a) ** 2 + (sew[sel, 1] / wrap.b) ** 2
    shrink = float(np.clip(math.sqrt(0.8 / ell.max()), SHRINK_MIN, 1.0)) if sel.any() else 1.0
    if rib is not None:  # кольцо рибаны низа уже изделия — тело на его высоте тоже должно быть внутри
        rw, z0, z1 = rib
        sel = (torso > 0.5) & (V[:, 2] < z0 + 0.03) & (V[:, 2] > z1 - 0.03)
        if sel.any():
            ell = (sew[sel, 0] / rw.a) ** 2 + (sew[sel, 1] / rw.b) ** 2
            shrink = min(shrink, float(np.clip(math.sqrt(0.75 / ell.max()), 0.7, 1.0)))
    grow = (PROFILE.get("body_grow", False) or rib is not None) and shrink < 0.999
    if grow:
        sew = sew.copy()
        sew[:, :2] *= (1 - (1 - shrink) * torso)[:, None]
        print(f"тело сужено до {shrink:.2f} в начале, растёт к кадру {POSE_FRAMES[1]}")
    if PROFILE.get("cut_hands"):
        # Длинный рукав: манжета сходится у запястья и цеплялась бы за кисть — кисть убираем (тело невидимо),
        # вместо неё — стержень толщиной с запястье по оси рукава: на нём держится и собирается манжета.
        keep = np.ones(len(V), bool)
        extra, base = [], len(V)
        for sgn in (1, -1):
            a = np.array([sgn * math.sin(math.radians(native)), 0, -math.cos(math.radians(native))])
            t = (V - np.array([sgn * jx, 0, jz])) @ a
            arm = (V[:, 0] * sgn > 0) & (warm > 0.5)
            keep &= ~((t > 0.42) & arm)
            c0 = V[arm & (np.abs(t - 0.40) < 0.015)].mean(0)
            u = np.cross(a, [0, 1, 0]); u /= np.linalg.norm(u); w = np.cross(a, u)
            nseg, nring = 16, 8
            start = base + len(extra)
            for k in range(nring):
                c = c0 + a * (0.25 * k / (nring - 1))
                for j in range(nseg):
                    th = 2 * math.pi * j / nseg
                    extra.append(c + PROFILE["wrist_r"] * (math.cos(th) * u + math.sin(th) * w))
            for k in range(nring - 1):
                for j in range(nseg):
                    i0 = start + k * nseg + j
                    i1 = start + k * nseg + (j + 1) % nseg
                    faces.append([i0, i1, i1 + nseg, i0 + nseg])
            faces.append([start + (nring - 1) * nseg + j for j in range(nseg)])
        faces = [fc for fc in faces if all(i >= base or keep[i] for i in fc)]
        V = np.vstack([V, np.array(extra)])
        sew2, warm2 = pose_body(V, (jx, jz), native, sew_angle, weights=True)
        sew = np.vstack([sew, sew2[base:]])  # к суженному телу добавляем стержни (они на руке — не сужаются)
    me.from_pydata(sew.tolist(), [], faces)
    me.update()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)  # нормали наружу — иначе столкновения тянут ткань внутрь
    # тело открыто (обрезано у бёдер), recalc может развернуть всё внутрь — проверяем по туловищу
    out = 0.0
    for f in bm.faces:
        c = f.calc_center_median()
        if abs(c.x) < 0.15 and -0.6 < c.z < -0.1:
            out += Vector((c.x, c.y, 0)).dot(f.normal) * f.calc_area()
    if out < 0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Mannequin", me)
    bpy.context.scene.collection.objects.link(ob)
    if abs(sew_angle - final_angle) > 1e-3 or grow:
        ob.shape_key_add(name="Basis")
        key = ob.shape_key_add(name="final")
        key.data.foreach_set("co", pose_body(V, (jx, jz), native, final_angle).ravel())
        key.value = 0.0
        key.keyframe_insert("value", frame=POSE_FRAMES[0])
        key.value = 1.0
        key.keyframe_insert("value", frame=POSE_FRAMES[1])
    ob.modifiers.new("Collision", "COLLISION")
    ob.collision.thickness_outer = 0.004
    ob.collision.damping = 0.5
    ob.collision.cloth_friction = float(os.environ.get("BODY_FRICTION", 8))
    print(f"тело {BODY}: сустав x {jx:.3f} z {jz:.3f}, рука {native:.0f}° → шитьё {sew_angle:.0f}° → {final_angle:.0f}°")
    return ob


def build_mannequin():
    pr, k = PROFILE, PROFILE["scale"]
    rings = [(z, a * k, b * k) for z, a, b in pr["rings"]]
    if pr["interpolate"]:  # частые кольца — чтобы грудь и талия были гладкими
        zs = np.arange(rings[0][0], rings[-1][0] - 1e-9, -0.015)
        rz = [r[0] for r in rings][::-1]
        rings = [(z, float(np.interp(z, rz, [r[1] for r in rings][::-1])),
                  float(np.interp(z, rz, [r[2] for r in rings][::-1]))) for z in zs] + [rings[-1]]
    bm = bmesh.new()
    bust = pr["bust"]

    def shape(p):
        x, y, z = p
        if bust and y < 0:
            g = math.exp(-((z - bust["z"]) / bust["sz"]) ** 2 - ((abs(x) - bust["x"] * k) / (bust["sx"] * k)) ** 2)
            y -= bust["amp"] * k * g * min(1.0, -y / 0.03)
        # основание шеи и верх груди спереди опущены (как у человека), плавно затухает к z=-0.10
        w = min(max((z + 0.10) / 0.10, 0.0), 1.0)
        return (x, y, z + 0.35 * min(y, 0.0) * w)

    loops = [[bm.verts.new(shape(p)) for p in superellipse_ring(*r, n=64 if pr["interpolate"] else 48, e=pr["ring_exp"])] for r in rings]
    n = len(loops[0])
    for r0, r1 in zip(loops, loops[1:]):
        for i in range(n):
            bm.faces.new((r0[i], r0[(i + 1) % n], r1[(i + 1) % n], r1[i]))
    bm.faces.new(loops[0])
    bm.faces.new(list(reversed(loops[-1])))
    jx, jz = pr["arm_joint"]
    r1, r2 = pr["arm_radii"]
    for sgn in (1, -1):
        s, a, u, t = sleeve_frame(sgn)
        joint = Vector((sgn * jx * k, 0, jz))
        geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=r1 * k, radius2=r2 * k,
                                     depth=0.46)
        rot = a.to_track_quat("Z", "Y").to_matrix().to_4x4()
        center = joint + a * 0.23
        mat = rot.copy()
        mat.translation = center
        bmesh.ops.transform(bm, matrix=mat, verts=geom["verts"])
        sph = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=pr["shoulder_r"] * k)
        bmesh.ops.translate(bm, vec=joint, verts=sph["verts"])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)  # нормали наружу — иначе столкновения тянут ткань внутрь
    bm.normal_update()
    me = bpy.data.meshes.new("Mannequin")
    bm.to_mesh(me)
    ob = bpy.data.objects.new("Mannequin", me)
    bpy.context.scene.collection.objects.link(ob)
    ob.modifiers.new("Collision", "COLLISION")
    ob.collision.thickness_outer = 0.004
    ob.collision.damping = 0.5
    ob.collision.cloth_friction = 8
    return ob


# ---------------------------------------------------------------- сборка

def main():
    argv = sys.argv[1:]
    meas_path, out_path = Path(argv[0]), Path(argv[1])
    preview_dir = Path(argv[argv.index("--preview") + 1]) if "--preview" in argv else None
    m = json.loads(meas_path.read_text(encoding="utf-8"))
    pat = P.build(m)
    cfg = P.garment_config(m)
    pc = {p["id"]: p for p in cfg["pieces"]}

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    PROFILE.clear()
    PROFILE.update(BODY_PROFILES[m["fit"]])
    if os.environ.get("ARM_ANGLE"):
        PROFILE["arm_angle"] = float(os.environ["ARM_ANGLE"])
    product = PRODUCTS[m.get("product", "tshirt")]
    ref = product["ref_chest"][m["fit"]] if product["ref_chest"] else PROFILE["ref_chest"]
    PROFILE["scale"] = m["chestHalf"] / ref
    PROFILE["cut_hands"] = P.is_sweatshirt(m)
    if PROFILE["cut_hands"]:  # запястье чуть тоньше манжеты (95% обхвата), иначе манжета натянута и соскальзывает
        PROFILE["wrist_r"] = min(WRIST_R, m["cuffLength"] * MM * 0.95 / (2 * math.pi))
    final_angle = PROFILE["arm_angle"]
    if BODY:
        bj = np.load(BODY, allow_pickle=True)["joint"]
        PROFILE["arm_joint"] = PROFILE["sleeve_axis"] = (float(bj[0]), float(bj[1]))
        # центр руки по глубине (y): у тела рука может сидеть дальше назад — рукав раскладываем по ней
        bv = np.load(BODY, allow_pickle=True)["verts"]
        na = math.radians(float(np.load(BODY, allow_pickle=True)["arm_angle"]))
        ax = np.array([math.sin(na), 0, -math.cos(na)])
        r = bv - np.array([bj[0], 0, bj[1]])
        t = r @ ax
        near = (t > 0.05) & (t < 0.2) & (bv[:, 0] > 0.05) & (np.linalg.norm(r - np.outer(t, ax), axis=1) < 0.08)
        PROFILE["arm_y"] = float(bv[near, 1].mean()) if near.any() else 0.0
        print(f"центр руки по глубине: y {PROFILE['arm_y'] * 1000:.0f} мм")
        if os.environ.get("SLEEVE_AXIS"):  # отладка: где раскладывать рукав (x, z), м
            PROFILE["sleeve_axis"] = tuple(map(float, os.environ["SLEEVE_AXIS"].split(",")))
        PROFILE["arm_angle"] = final_angle + SEW_EXTRA  # рукава раскладываются под углом шитья
    wrap = EllipseWrap(m["chestHalf"] / 2 * MM, PROFILE["wrap_b"] * PROFILE["scale"])
    sleeve_r_mm = m["sleeveBicepHalf"] * 2 / (2 * math.pi)

    all_pos, all_uvpat, all_faces, face_piece, vert_piece = [], [], [], [], []
    segs_global = {}
    sweat = P.is_sweatshirt(m)
    seg_n = {}  # число интервалов сегментов изделия — по нему размечается край рибаны
    piece_ids = ["front", "back", "sleeve_left", "sleeve_right"] + (RIB_PIECES if sweat else [])
    if sweat:
        L = m["hemRibLength"]
        rib_wrap = EllipseWrap(L / 4 * MM, wrap.b * (L / 4) / (m["chestHalf"] / 2))
        # манжета в начале — по ширине низа рукава (свободно вокруг «запястья»), шов стягивает её сам
        cuff_r_mm = max(m["cuffLength"], 2 * m["sleeveOpeningHalf"]) / (2 * math.pi)
    for pid in piece_ids:
        counts = None
        if pid == "hem_rib":
            segs = pat["hem_rib"]
            counts = {"top_a": seg_n[("front", "hem")], "top_b": seg_n[("back", "hem")]}
            counts["bottom"] = counts["top_a"] + counts["top_b"]
        elif pid.startswith("cuff"):
            segs = pat["cuff"]
            counts = {"top": seg_n[("sleeve_left", "cuff")]}
            counts["bottom"] = counts["top"]
        else:
            segs = pat["sleeve"] if pid.startswith("sleeve") else pat[pid]
        verts, faces, seg_idx = mesh_piece(segs, counts)
        for name, idx in seg_idx.items():
            seg_n[(pid, name)] = len(idx) - 1
        off = len(all_pos)
        for x, y in verts:
            if pid == "front":
                p = wrap.place(x, y, back=False)
            elif pid == "back":
                p = wrap.place(x, y, back=True)
            elif pid == "hem_rib":
                # верх рибаны — у низа изделия; первая половина — спереди, вторая — сзади
                yy = m["bodyLength"] + y
                p = rib_wrap.place(x - L / 4, yy, back=False) if x <= L / 2 else rib_wrap.place(x - 3 * L / 4, yy, back=True)
            elif pid.startswith("cuff"):
                cl = m["cuffLength"]  # растянута по кругу радиуса cuff_r_mm на полный оборот
                p = place_sleeve((x - cl / 2) * (2 * math.pi * cuff_r_mm / cl), m["sleeveLength"] + y,
                                 1 if pid == "cuff_left" else -1, cuff_r_mm)
            else:
                p = place_sleeve(x, y, 1 if pid == "sleeve_left" else -1, sleeve_r_mm)
            all_pos.append(p)
            all_uvpat.append((x, y))
            vert_piece.append(pid)
        for f in faces:
            all_faces.append(tuple(int(i) + off for i in f))
            face_piece.append(pid)
        for name, idx in seg_idx.items():
            segs_global[(pid, name)] = [i + off for i in idx]

    pos = np.array(all_pos)

    def cap_front(sleeve):
        r = segs_global[(sleeve, "cap_r")]
        return ("cap_r", "cap_l") if pos[r[len(r) // 2], 1] < 0 else ("cap_l", "cap_r")

    sl_f, sl_b = cap_front("sleeve_left")
    sr_f, sr_b = cap_front("sleeve_right")
    seams = [
        (("front", "shoulder_r"), ("back", "shoulder_l")),
        (("front", "shoulder_l"), ("back", "shoulder_r")),
        (("front", "side_r"), ("back", "side_l")),
        (("front", "side_l"), ("back", "side_r")),
        (("front", "armhole_r"), ("sleeve_left", sl_f)),
        (("back", "armhole_l"), ("sleeve_left", sl_b)),
        (("front", "armhole_l"), ("sleeve_right", sr_f)),
        (("back", "armhole_r"), ("sleeve_right", sr_b)),
        (("sleeve_left", "underarm_r"), ("sleeve_left", "underarm_l")),
        (("sleeve_right", "underarm_r"), ("sleeve_right", "underarm_l")),
    ]
    if sweat:
        seams += [
            (("front", "hem"), ("hem_rib", "top_a")),
            (("back", "hem"), ("hem_rib", "top_b")),
            (("hem_rib", "end_l"), ("hem_rib", "end_r")),
            (("sleeve_left", "cuff"), ("cuff_left", "top")),
            (("sleeve_right", "cuff"), ("cuff_right", "top")),
            (("cuff_left", "end_l"), ("cuff_left", "end_r")),
            (("cuff_right", "end_l"), ("cuff_right", "end_r")),
        ]
        # у рибаны направление шва выбираем по начальной раскладке: концы должны встречаться
        for sa, sb in seams:
            if sa[0] in RIB_PIECES or sb[0] in RIB_PIECES:
                ia, ib = segs_global[sa], segs_global[sb]
                # по всем точкам, а не по концам: у замкнутого кольца (манжета) концы совпадают
                pa, pb = np.asarray([pos[i] for i in ia]), np.asarray([pos[i] for i in ib])
                same = np.linalg.norm(pa - pb, axis=1).sum()
                flip = np.linalg.norm(pa - pb[::-1], axis=1).sum()
                if flip < same:
                    segs_global[sb] = list(reversed(ib))
    pairs = []
    seam_pairs = {}
    for sa, sb in seams:
        ia, ib = segs_global[sa], segs_global[sb]
        assert len(ia) == len(ib), f"шов {sa}↔{sb}: {len(ia)} != {len(ib)} точек"
        pairs.extend(zip(ia, ib))
        seam_pairs[f"{sa[0]}.{sa[1]}↔{sb[0]}.{sb[1]}"] = list(zip(ia, ib))
    pairs = [(a, b) for a, b in pairs if a != b]

    # ---- объект ткани
    me = bpy.data.meshes.new("Tshirt")
    sew_edges = [(a, b) for a, b in pairs]
    me.from_pydata(all_pos, sew_edges, all_faces)
    me.update()
    cloth = bpy.data.objects.new("Tshirt", me)
    scene.collection.objects.link(cloth)

    # нормали наружу: проверяем по каждой детали
    for pid in piece_ids:
        votes = 0
        for poly, fp in zip(me.polygons, face_piece):
            if fp != pid:
                continue
            c = poly.center
            if pid in ("front", "back", "hem_rib"):
                out = Vector((c.x, c.y, 0))
            else:
                s, a, u, t = sleeve_frame(1 if pid in ("sleeve_left", "cuff_left") else -1)
                d = c - s
                out = d - a * d.dot(a)
            votes += 1 if poly.normal.dot(out) > 0 else -1
        if votes < 0:
            for poly, fp in zip(me.polygons, face_piece):
                if fp == pid:
                    poly.flip()
    me.update()

    rib = None
    if sweat:
        rib = (rib_wrap, Z0 - m["bodyLength"] * MM, Z0 - (m["bodyLength"] + m["hemRibHeight"]) * MM)
    girth = None
    if BODY and GIRTH_EASE > 0:
        wz, hz = m.get("waistFromTop", m["bodyLength"] * 0.6) * MM, m["bodyLength"] * MM
        cz = m["armholeDepth"] * MM + 0.04  # грудь — чуть ниже подмышки (выше в срез попадают руки)
        girth = ([Z0 - cz, Z0 - wz, Z0 - hz],
                 [2 * m["chestHalf"] * MM, 2 * m.get("waistHalf", m["chestHalf"]) * MM, 2 * m.get("hemHalf", m["chestHalf"]) * MM])
    body = build_body_mannequin(PROFILE["arm_angle"], final_angle, wrap, rib, girth) if BODY else build_mannequin()
    if not BODY and SEW_EXTRA:
        raise SystemExit("SEW_EXTRA работает только с BODY")

    mod = cloth.modifiers.new("Cloth", "CLOTH")
    s = mod.settings
    s.quality = int(os.environ.get("SIM_QUALITY", 10))
    s.mass = product["mass"]
    s.air_damping = 2.0
    s.tension_stiffness = 15
    s.compression_stiffness = 40
    s.shear_stiffness = 5
    # плотный хлопок: жёсткость на изгиб высокая — складки крупные и мягкие, без мелкой ряби
    s.bending_stiffness = float(os.environ.get("BENDING", product["bending"]))
    s.tension_damping = 5
    s.use_sewing_springs = True
    s.sewing_force_max = float(PROFILE["sewing_force"])
    s.effector_weights.gravity = 0.0
    s.effector_weights.keyframe_insert("gravity", frame=50)
    s.effector_weights.gravity = 1.0
    s.effector_weights.keyframe_insert("gravity", frame=80)
    cs = mod.collision_settings
    cs.distance_min = 0.004
    cs.collision_quality = 4
    # самостолкновения: ткань у проймы не складывается «внахлёст» сама на себя
    cs.use_self_collision = os.environ.get("SELF_COLLISION", "0") == "1"
    cs.self_distance_min = 0.003
    if os.environ.get("DUMP_INIT"):  # отладка: сцена до симуляции
        bpy.ops.wm.save_as_mainfile(filepath=os.environ["DUMP_INIT"])
        raise SystemExit(0)
    total_frames = SIM_FRAMES + SETTLE_FRAMES
    if SETTLE_FRAMES:
        s.keyframe_insert("air_damping", frame=SIM_FRAMES)
        s.air_damping = 12.0
        s.keyframe_insert("air_damping", frame=total_frames)
    mod.point_cache.frame_start = 1
    mod.point_cache.frame_end = total_frames
    scene.frame_start, scene.frame_end = 1, total_frames

    cache = os.environ.get("SIM_CACHE")  # для отладки: повторно использовать результат симуляции
    frames = range(1, total_frames + 1)
    if cache and Path(cache).exists():
        frames = []
    for f in frames:
        scene.frame_set(f)
        if f % 10 == 0:
            dgf = bpy.context.evaluated_depsgraph_get()
            co = np.array([v.co[:] for v in cloth.evaluated_get(dgf).data.vertices])
            print(f"  кадр {f}/{total_frames}: z {co[:, 2].min():.3f}..{co[:, 2].max():.3f}, "
                  f"x {co[:, 0].min():.3f}..{co[:, 0].max():.3f}, g={s.effector_weights.gravity:.2f}", flush=True)

    if os.environ.get("DUMP_END"):  # отладка: сцена после симуляции (ткань + тело)
        dg = bpy.context.evaluated_depsgraph_get()
        for o in (cloth, body):
            e = o.evaluated_get(dg)
            me2 = bpy.data.meshes.new_from_object(e)
            o2 = bpy.data.objects.new(o.name + "_end", me2)
            scene.collection.objects.link(o2)
        bpy.ops.wm.save_as_mainfile(filepath=os.environ["DUMP_END"])
    if frames:
        dg = bpy.context.evaluated_depsgraph_get()
        sim = np.array([v.co[:] for v in cloth.evaluated_get(dg).data.vertices])
        if cache:
            np.save(cache, sim)
    else:
        sim = np.load(cache)
    assert len(sim) == len(all_pos)
    if os.environ.get("SYMMETRIZE", "0") == "1":
        def init_pos(pid, x, y):
            if pid == "front":
                return np.array(wrap.place(x, y, back=False))
            if pid == "back":
                return np.array(wrap.place(x, y, back=True))
            return np.array(place_sleeve(x, y, 1 if pid == "sleeve_left" else -1, sleeve_r_mm))
        sim = symmetrize(sim, np.array(all_uvpat), vert_piece, all_faces, face_piece, init_pos)

    if sweat and os.environ.get("ROUND_CUFFS", "1") == "1":
        sim = round_cuffs(sim, all_uvpat, vert_piece, pairs, m)

    sew_gap = np.array([np.linalg.norm(sim[a] - sim[b]) for a, b in pairs])
    print(f"зазор швов после симуляции: среднее {sew_gap.mean()*1000:.1f} мм, макс {sew_gap.max()*1000:.1f} мм")
    for name, pp in seam_pairs.items():
        g = max(np.linalg.norm(sim[a] - sim[b]) for a, b in pp)
        if g > 0.005:
            print(f"  шов {name}: макс зазор {g*1000:.1f} мм")

    # ---- финальный меш: сварка швов
    bpy.data.objects.remove(cloth)
    bm = bmesh.new()
    seam_layer = bm.verts.layers.int.new("seam")  # слой заводим до вершин: новый слой делает старые ссылки недействительными
    bverts = [bm.verts.new(p) for p in sim]
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    pieces_all = PIECES + (RIB_PIECES if sweat else [])
    piece_mat = {pid: i for i, pid in enumerate(pieces_all)}

    def uv_of(pid, x, y):
        info = pc[pid]
        ox, oy = info["patternOrigin"]
        return ((x + ox) / info["widthMm"], 1 - (y + oy) / info["heightMm"])

    for f, pid in zip(all_faces, face_piece):
        face = bm.faces.new([bverts[i] for i in f])
        face.material_index = piece_mat[pid]
        for loop in face.loops:
            x, y = all_uvpat[loop.vert.index]
            loop[uv_layer].uv = uv_of(pid, x, y)

    # объединяем пары вершин шва (через union-find, т.к. углы участвуют в нескольких швах)
    parent = list(range(len(bverts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b in pairs:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra
    groups = {}
    for i in range(len(bverts)):
        groups.setdefault(find(i), []).append(i)
    targetmap = {}
    for root, members in groups.items():
        if len(members) > 1:
            c = np.mean([sim[i] for i in members], axis=0)
            bverts[root].co = Vector(c)
            for i in members:
                if i != root:
                    targetmap[bverts[i]] = bverts[root]
    for root, members in groups.items():
        if len(members) > 1:
            # 1 — шов, 2 — узел, где сходятся три и больше краёв деталей
            bverts[root][seam_layer] = 2 if len(members) > 2 else 1
    bmesh.ops.weld_verts(bm, targetmap=targetmap)
    # единое направление граней по всей футболке (иначе на швах нормали гасят друг друга)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.normal_update()
    centre = Vector(np.mean([v.co[:] for v in bm.verts], axis=0))
    if sum((f.calc_center_median() - centre).dot(f.normal) * f.calc_area() for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    shade_normals = smooth_surface(bm, seam_layer=seam_layer)
    shade_layer = bm.verts.layers.float_vector.new("shade_n")
    for v, n in zip(bm.verts, shade_normals):
        v[shade_layer] = Vector(n)
    bm.normal_update()


    # ---- бейка горловины
    neck_len_m = pc["neck"]["widthMm"]
    rib_h = m["neckRibHeight"] * MM
    boundary = [e for e in bm.edges if e.is_boundary]
    # горловина — граничный контур, проходящий через самую высокую точку на передней центральной линии
    loops = []
    seen = set()
    for e in boundary:
        if e in seen:
            continue
        loop_edges = [e]
        seen.add(e)
        v = e.verts[1]
        start = e.verts[0]
        verts_loop = [start]
        while v != start:
            verts_loop.append(v)
            nxt = [x for x in v.link_edges if x.is_boundary and x not in seen]
            if not nxt:
                break
            seen.add(nxt[0])
            v = nxt[0].other_vert(v)
        loops.append(verts_loop)
    neck_loop = max(loops, key=lambda L: np.mean([v.co.z for v in L]))
    L = len(neck_loop)
    # начинаем с центра спинки (максимальный y), направление — к левому плечу (+X)
    i0 = max(range(L), key=lambda i: neck_loop[i].co.y - abs(neck_loop[i].co.x))
    neck_loop = neck_loop[i0:] + neck_loop[:i0]
    if (neck_loop[1].co.x - neck_loop[0].co.x) < 0:
        neck_loop = [neck_loop[0]] + list(reversed(neck_loop[1:]))
    dirs = []
    for i, v in enumerate(neck_loop):
        prev_v, next_v = neck_loop[i - 1], neck_loop[(i + 1) % L]
        tangent = (next_v.co - prev_v.co).normalized()
        d = tangent.cross(v.normal).normalized()
        inner = sum((f.calc_center_median() for f in v.link_faces), Vector()) / max(1, len(v.link_faces))
        if d.dot(v.co - inner) < 0:
            d = -d
        dirs.append(d)
    # направление бейки сглаживается по соседям, чтобы мелкие заломы края не давали «зубцов»
    W = 5
    ring = []
    for i, v in enumerate(neck_loop):
        d = sum((dirs[(i + k) % L] for k in range(-W, W + 1)), Vector()).normalized()
        ring.append(bm.verts.new(v.co + d * rib_h))
    cum = [0.0]
    for i in range(1, L + 1):
        cum.append(cum[-1] + (neck_loop[i % L].co - neck_loop[i - 1].co).length)
    total = cum[-1]
    for i in range(L):
        j = (i + 1) % L
        face = bm.faces.new((neck_loop[i], neck_loop[j], ring[j], ring[i]))
        face.material_index = piece_mat["neck"]
        u0, u1 = cum[i] / total, cum[i + 1] / total
        uvs = [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]
        for loop, uv in zip(face.loops, uvs):
            loop[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if f.material_index == piece_mat["neck"]])
    print(f"горловина: {total*1000:.0f} мм по 3D, {neck_len_m:.0f} мм по выкройке")

    out_me = bpy.data.meshes.new("Tshirt")
    bm.to_mesh(out_me)
    bm.free()
    for p in out_me.polygons:
        p.use_smooth = True
    sn = out_me.attributes["shade_n"].data
    vn = [tuple(sn[i].vector) if sn[i].vector.length > 0.5 else tuple(v.normal)  # у бейки — свои нормали
          for i, v in enumerate(out_me.vertices)]
    out_me.normals_split_custom_set_from_vertices(vn)
    out_me.attributes.remove(out_me.attributes["shade_n"])
    shirt = bpy.data.objects.new("Tshirt", out_me)
    scene.collection.objects.link(shirt)
    for pid in pieces_all:
        mat = bpy.data.materials.new(pid)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = (0.9, 0.9, 0.9, 1)
        bsdf.inputs["Roughness"].default_value = 0.9
        mat.use_backface_culling = False
        shirt.data.materials.append(mat)

    report = distortion_report(out_me, pc)
    print(json.dumps(report, ensure_ascii=False, indent=1))

    # ---- экспорт
    body.hide_render = True
    bpy.ops.object.select_all(action="DESELECT")
    shirt.select_set(True)
    bpy.context.view_layer.objects.active = shirt
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out_path), export_format="GLB", use_selection=True,
                              export_yup=True, export_texcoords=True, export_normals=True,
                              export_materials="EXPORT")
    print("GLB:", out_path, f"{out_path.stat().st_size/1024:.0f} КБ,",
          f"{len(out_me.vertices)} вершин, {sum(len(p.vertices)-2 for p in out_me.polygons)} треугольников")
    if preview_dir:
        preview_dir.mkdir(parents=True, exist_ok=True)
        (preview_dir / "distortion_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1),
                                                             encoding="utf-8")
        render_previews(shirt, body, pc, preview_dir)


def round_cuffs(sim, uvpat, vert_piece, pairs, m, blend_mm=100.0):
    """Манжета-рибана в симуляции не держит форму: сплющивается в «губы» или «сердечко». После симуляции
    ставим её ровным цилиндром (обхват = длина манжеты) на оси рукава; низ рукава на blend_mm плавно
    сужается к ней. Угол каждой точки берётся по выкройке, поворот кольца — как получился в симуляции."""
    sim = sim.copy()
    vp = np.array(vert_piece)
    uv = np.array(uvpat, dtype=float)
    cl, ch, sl = m["cuffLength"], m["cuffHeight"], m["sleeveLength"]
    rc = cl * MM / (2 * math.pi)
    partner = {}  # точка низа рукава → точка верха манжеты
    for a, b in pairs:
        pa, pb = vert_piece[a], vert_piece[b]
        if pa.startswith("sleeve") and pb.startswith("cuff"):
            partner[a] = b
        elif pb.startswith("sleeve") and pa.startswith("cuff"):
            partner[b] = a
    for side in ("left", "right"):
        ci = np.where(vp == f"cuff_{side}")[0]
        si = np.where(vp == f"sleeve_{side}")[0]
        d = sl - uv[si, 1]  # расстояние по выкройке до низа рукава, мм
        # ось рукава — по предплечью над манжетой (там симуляция ровная)
        fore = sim[si[(d > 40) & (d < 220)]]
        c = fore.mean(0)
        _, _, vt = np.linalg.svd(fore - c)
        a = vt[0]
        if (sim[ci].mean(0) - c) @ a < 0:
            a = -a
        e1 = np.cross(a, [0.0, 1.0, 0.0])
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)

        def cyl(P):
            r = P - c
            t = r @ a
            return t, np.hypot(r @ e1, r @ e2), np.arctan2(r @ e2, r @ e1)

        edge = np.array([i for i in si[d < 0.5] if i in partner])
        top = ci[uv[ci, 1] < 0.5]
        t_seam = np.median(np.concatenate([cyl(sim[edge])[0], cyl(sim[top])[0]]))
        # поворот и направление обхода кольца — те, что ближе к симуляции
        _, _, phi = cyl(sim[ci])
        base = 2 * math.pi * uv[ci, 0] / cl
        best = max((abs(np.exp(1j * (phi - s * base)).sum()), s) for s in (1, -1))
        s = best[1]
        th0 = np.angle(np.exp(1j * (phi - s * base)).sum())
        th = th0 + s * base
        y = uv[ci, 1]
        r = rc * (1 + 0.03 * np.sin(math.pi * y / ch))  # чуть «бочкой», как надетая рибана
        new = c + np.outer(t_seam + y * MM, a) + r[:, None] * (np.outer(np.cos(th), e1) + np.outer(np.sin(th), e2))
        # сдвиг низа рукава: на шве — к точке манжеты, выше — плавно затухает
        t_e, rho_e, phi_e = cyl(sim[edge])
        tgt = {}
        for k, i in enumerate(ci):
            tgt[i] = new[k]
        dphi_e, dt_e = [], []
        for k, i in enumerate(edge):
            q = tgt[partner[i]] - c
            dphi_e.append(math.remainder(math.atan2(q @ e2, q @ e1) - phi_e[k], 2 * math.pi))
            dt_e.append(q @ a - t_e[k])
        dphi_e, dt_e = np.array(dphi_e), np.array(dt_e)
        near = si[d < blend_mm]
        dn = sl - uv[near, 1]
        w = 1 - smoothstep(0.0, blend_mm, dn)
        t, rho, phi = cyl(sim[near])
        # поправку угла и длины берём у ближайшей по углу точки низа рукава
        j = np.abs(np.angle(np.exp(1j * (phi[:, None] - phi_e[None, :])))).argmin(1)
        phi2 = phi + w * dphi_e[j]
        t2 = t + w * dt_e[j]
        rho2 = rho + w * (rc - rho)
        sim[near] = c + np.outer(t2, a) + rho2[:, None] * (np.outer(np.cos(phi2), e1) + np.outer(np.sin(phi2), e2))
        sim[ci] = new
        for i in edge:
            sim[i] = tgt[partner[i]]
        print(f"манжета {side}: цилиндр R {rc*1000:.1f} мм, рукав сужен на {blend_mm:.0f} мм "
              f"(был радиус у шва {np.median(rho_e)*1000:.0f} мм)")
    return sim


def symmetrize(sim, uv, vert_piece, faces, face_piece, init_pos):
    """Футболка симметрична, а симуляция — нет: одна сторона выходит глаже другой (залом у проймы и т. п.).
    Берём более гладкую половину и зеркально переносим её на другую. Соответствие точек — по выкройке:
    точка (x, y) детали ↔ (±x, y) той же детали (перёд, спинка) или парного рукава."""
    n = len(sim)
    vp = np.array(vert_piece)
    faces = np.array(faces)
    fp = np.array(face_piece)
    # шероховатость: насколько точка отходит от среднего соседей
    nb = [[] for _ in range(n)]
    for f in faces:
        for k in range(3):
            nb[f[k]].append(f[(k + 1) % 3])
            nb[f[(k + 1) % 3]].append(f[k])
    lap = np.array([np.linalg.norm(sim[nb[i]].mean(0) - sim[i]) if nb[i] else 0.0 for i in range(n)])
    rough = {sg: lap[(np.sign(sim[:, 0]) == sg) & (np.abs(sim[:, 0]) > 0.02)].sum() for sg in (1, -1)}
    src = 1 if rough[1] <= rough[-1] else -1
    print(f"симметрия: шероховатость +X {rough[1]:.3f}, -X {rough[-1]:.3f} → берём {'+X' if src > 0 else '-X'}")

    partner = {"front": "front", "back": "back", "sleeve_left": "sleeve_right", "sleeve_right": "sleeve_left"}
    flipx = np.array([-1.0, 1.0, 1.0])
    # знак x у парной точки: подбираем по начальной раскладке (до симуляции)
    sign = {}
    for pid in partner:
        i = int(np.argmax(np.where(vp == pid, np.abs(uv[:, 0]) + 0.1 * uv[:, 1], -1)))
        x, y = uv[i]
        p0 = init_pos(pid, x, y) * flipx
        sign[pid] = min((1, -1), key=lambda sg: np.linalg.norm(init_pos(partner[pid], sg * x, y) - p0))

    # поиск треугольника выкройки по сетке ячеек
    cell = 20.0
    grids = {}
    for pid in partner:
        tris = faces[fp == pid]
        T = uv[tris]
        g = {}
        lo, hi = np.floor(T.min(1) / cell).astype(int), np.floor(T.max(1) / cell).astype(int)
        for t in range(len(tris)):
            for cx in range(lo[t, 0], hi[t, 0] + 1):
                for cy in range(lo[t, 1], hi[t, 1] + 1):
                    g.setdefault((cx, cy), []).append(t)
        grids[pid] = (tris, T, g)

    def sample(pid, q):
        tris, T, g = grids[pid]
        cand = g.get((int(np.floor(q[0] / cell)), int(np.floor(q[1] / cell))), [])
        best, bw = None, None
        for t in cand:
            a, b, c = T[t]
            m = np.array([b - a, c - a]).T
            det = np.linalg.det(m)
            if abs(det) < 1e-12:
                continue
            l1, l2 = np.linalg.solve(m, q - a)
            w = np.array([1 - l1 - l2, l1, l2])
            if best is None or w.min() > bw.min():
                best, bw = t, w
            if w.min() >= -1e-6:
                break
        if best is None:  # вне детали (погрешность на краю) — ближайшая точка
            ids = np.where(vp == pid)[0]
            return sim[ids[np.argmin(np.linalg.norm(uv[ids] - q, axis=1))]]
        bw = np.clip(bw, 0, None)
        bw /= bw.sum()
        return (sim[tris[best]] * bw[:, None]).sum(0)

    out = sim.copy()
    for i in range(n):
        pid = vp[i]
        x, y = uv[i]
        side = np.sign(init_pos(pid, x, y)[0])
        if pid in ("front", "back") and abs(x) < 1e-6:
            out[i, 0] = 0.0  # центральная линия
            continue
        if side == src:
            continue
        out[i] = sample(partner[pid], np.array([sign[pid] * x, y])) * flipx
    return out


def smooth_surface(bm, iters=SMOOTH_ITERS, shade_iters=SHADE_ITERS, lam=0.5, mu=-0.53, seam_layer=None):
    """Сглаживание Таубина: убирает мелкие заломы и рябь, почти не уменьшая объём.
    Края (низ, манжеты, горловина) сглаживаются только вдоль самого края — он становится ровной линией."""
    verts = list(bm.verts)
    idx = {v: i for i, v in enumerate(verts)}
    src, dst = [], []
    for v in verts:
        for e in v.link_edges:
            if v.is_boundary and not e.is_boundary:
                continue
            src.append(idx[v])
            dst.append(idx[e.other_vert(v)])
    src, dst = np.array(src), np.array(dst)
    deg = np.bincount(src, minlength=len(verts)).astype(float)[:, None]
    co = np.array([v.co[:] for v in verts])
    tris = np.array([[idx[v] for v in f.verts[:3]] for f in bm.faces])
    boundary = np.array([v.is_boundary for v in verts])

    def vertex_normals(co):
        fn = np.cross(co[tris[:, 1]] - co[tris[:, 0]], co[tris[:, 2]] - co[tris[:, 0]])
        vn = np.zeros_like(co)
        for k in range(3):
            np.add.at(vn, tris[:, k], fn)
        return vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)

    def step(co, k, n, move_boundary=True, tangent=False):
        acc = np.zeros_like(co)
        np.add.at(acc, src, co[dst])
        d = acc / np.maximum(deg, 1) - co
        # внутри поверхности двигаем только по нормали: ткань не «съезжает» и принт не искажается
        # (у швов — и вдоль поверхности: там бывают нахлёсты ткани, их нормалью не расправить)
        d_n = d if tangent else n * np.sum(d * n, axis=1, keepdims=True)
        d = np.where(boundary[:, None], d if move_boundary else 0.0, d_n)
        return co + k * d

    # Расправляем подвороты: у швов край детали иногда ложится «внахлёст» (треугольники вывернуты).
    # Двигаем только вершины вывернутых треугольников и соседей — узкая полоса у шва, принт не задевается.
    # пары соседних треугольников (общее ребро)
    ekey = {}
    pairs_f = []
    for fi, t in enumerate(tris):
        for k in range(3):
            e = (min(t[k], t[(k + 1) % 3]), max(t[k], t[(k + 1) % 3]))
            if e in ekey:
                pairs_f.append((ekey[e], fi))
            else:
                ekey[e] = fi
    pairs_f = np.array(pairs_f)
    fixed = 0
    for it in range(400):
        fn = np.cross(co[tris[:, 1]] - co[tris[:, 0]], co[tris[:, 2]] - co[tris[:, 0]])
        fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
        sharp = np.einsum("ij,ij->i", fn[pairs_f[:, 0]], fn[pairs_f[:, 1]]) < 0.4  # излом круче ~65°
        bad = np.zeros(len(tris), bool)
        bad[pairs_f[sharp].ravel()] = True
        if not bad.any():
            break
        if it == 0:
            print(f"подвороты у швов: {int(bad.sum())} треугольников")
        mask = np.zeros(len(verts), bool)
        mask[tris[bad].ravel()] = True
        grown = mask.copy()
        grown[dst[mask[src]]] = True
        acc = np.zeros_like(co)
        np.add.at(acc, src, co[dst])
        d = acc / np.maximum(deg, 1) - co
        co = np.where((grown & ~boundary)[:, None], co + 0.5 * d, co)
        fixed = it + 1
    else:
        print(f"подвороты: осталось {int(bad.sum())} треугольников")
    if fixed:
        print(f"подвороты расправлены за {fixed} шагов")
    for _ in range(iters):
        n = vertex_normals(co)
        co = step(step(co, lam, n), mu, n)
    nbr = [[idx[e.other_vert(v)] for e in v.link_edges] for v in verts]

    def band(min_level, rings):
        """Вес полосы вокруг отмеченных точек: 1 на них, к краю плавно спадает до 0."""
        ring = np.full(len(verts), -1)
        front = [i for i, v in enumerate(verts) if v[seam_layer] >= min_level and not v.is_boundary]
        for i in front:
            ring[i] = 0
        for r in range(1, rings + 1):
            nxt = []
            for i in front:
                for j in nbr[i]:
                    if ring[j] < 0:
                        ring[j] = r
                        nxt.append(j)
            front = nxt
        return np.where(ring >= 0, 1 - ring / (rings + 1), 0.0)[:, None] * (~boundary)[:, None]

    if seam_layer is not None and SEAM_ITERS > 0:
        w = band(1, SEAM_RINGS)
        for _ in range(SEAM_ITERS):
            n = vertex_normals(co)
            co = co + w * (step(step(co, lam, n, tangent=SEAM_TANGENT), mu, n, tangent=SEAM_TANGENT) - co)
    if CRINKLE_ITERS > 0:
        # Точечная доводка, как кистью Smooth: находим места с острыми заломами (соседние грани под углом)
        # и разглаживаем только их, по нормали — раскрой и принт не сдвигаются.
        fn = np.cross(co[tris[:, 1]] - co[tris[:, 0]], co[tris[:, 2]] - co[tris[:, 0]])
        fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
        vn = vertex_normals(co)
        dev = np.zeros(len(verts))
        for k in range(3):
            np.maximum.at(dev, tris[:, k], 1 - np.sum(fn * vn[tris[:, k]], axis=1))
        mark = smoothstep(0.01, 0.04, dev)  # ~8°…16° между гранью и нормалью точки
        level = mark.copy()
        for r in range(CRINKLE_RINGS):  # расширяем пятно на несколько рядов с плавным спадом
            grown = level.copy()
            np.maximum.at(grown, src, level[dst] * (1 - 1 / (CRINKLE_RINGS + 1)))
            level = grown
        w = (level * (~boundary))[:, None]
        print(f"доводка заломов: {int((mark > 0.5).sum())} точек, пятна {int((level > 0.05).sum())} точек")
        for _ in range(CRINKLE_ITERS):
            n = vertex_normals(co)
            co = co + w * (step(step(co, lam, n), mu, n) - co)
    if seam_layer is not None and JUNCTION_ITERS > 0:
        # В узлах швов ткань сминается «внахлёст» — расправляем и вдоль поверхности (пятно ~4 см, принтов там нет)
        w = band(2, JUNCTION_RINGS)
        for _ in range(JUNCTION_ITERS):
            n = vertex_normals(co)
            co = co + w * (step(step(co, lam, n, tangent=True), mu, n, tangent=True) - co)
    for v, c in zip(verts, co):
        v.co = Vector(c)
    # Для освещения берём нормали ещё более гладкой копии: мелкая рябь не видна, а форма и
    # раскрой (а значит, и размер принта) не меняются.
    shade = co.copy()
    # Тут обычное (не Таубина) сглаживание: оно убирает и крупные бугры. Сжатие копии не важно — берём только нормали.
    for _ in range(shade_iters):
        shade = step(shade, lam, vertex_normals(shade), move_boundary=False)
    return vertex_normals(shade)


def dist_to_outline(p, outline):
    q = np.array(outline, dtype=float)
    a, b = q, np.roll(q, -1, axis=0)
    ab = b - a
    t = np.clip(np.sum((p - a) * ab, 1) / np.maximum(np.sum(ab * ab, 1), 1e-12), 0, 1)
    return float(np.min(np.linalg.norm(a + ab * t[:, None] - p, axis=1)))


def distortion_report(me, pc):
    """Растяжение UV → 3D по треугольникам (1.0 = без искажений), в мм."""
    me.calc_loop_triangles()
    uv = me.uv_layers["UVMap"].data
    mats = [m.name for m in me.materials]
    stats = {}
    for lt in me.loop_triangles:
        pid = mats[lt.material_index]
        info = pc[pid]
        if not info["printable"]:
            continue
        W, H = info["widthMm"], info["heightMm"]
        p2 = [np.array([uv[l].uv[0] * W, (1 - uv[l].uv[1]) * H]) for l in lt.loops]
        p3 = [np.array(me.vertices[v].co[:]) * 1000 for v in lt.vertices]
        E2 = np.stack([p2[1] - p2[0], p2[2] - p2[0]], 1)
        E3 = np.stack([p3[1] - p3[0], p3[2] - p3[0]], 1)
        if abs(np.linalg.det(E2)) < 1e-9:
            continue
        J = E3 @ np.linalg.inv(E2)
        sv = np.linalg.svd(J, compute_uv=False)
        c = (p2[0] + p2[1] + p2[2]) / 3
        stats.setdefault(pid, []).append((sv[0], sv[1], abs(np.linalg.det(E2)) / 2,
                                          dist_to_outline(c, info["outline"])))
    out = {}
    for pid, arr in stats.items():
        a = np.array(arr)
        w = a[:, 2] / a[:, 2].sum()
        dev = np.maximum(np.abs(a[:, 0] - 1), np.abs(a[:, 1] - 1))
        area3 = (a[:, 0] * a[:, 1] * a[:, 2]).sum() / a[:, 2].sum()
        out[pid] = {
            "растяжение_среднее_%": round(float((dev * w).sum() * 100), 2),
            "растяжение_p95_%": round(float(np.percentile(dev, 95) * 100), 2),
            "площадь_3D_к_выкройке": round(float(area3), 4),
            # дальше 50 мм от краёв детали — там, где обычно печатают
            "растяжение_p95_вдали_от_швов_%": round(float(np.percentile(dev[a[:, 3] > 50], 95) * 100), 2),
        }
    return out


def grid_image(name, w_mm, h_mm, color, ppmm=2):
    W, H = int(round(w_mm * ppmm)), int(round(h_mm * ppmm))
    img = np.ones((H, W, 4), dtype=np.float32)
    img[..., :3] = color
    ys, xs = np.mgrid[0:H, 0:W]
    xm, ym = xs / ppmm, ys / ppmm
    minor = (np.abs((xm + 0.25) % 10) < 0.5) | (np.abs((ym + 0.25) % 10) < 0.5)
    major = (np.abs((xm + 0.75) % 50) < 1.5) | (np.abs((ym + 0.75) % 50) < 1.5)
    img[minor, :3] *= 0.55
    img[major, :3] = 0.08
    # метка ориентации: тёмный квадрат 40×40 мм левее центра, 140 мм от верха (проверка «не зеркально»)
    cx = w_mm / 2
    m = (xm > cx - 150) & (xm < cx - 110) & (ym > 140) & (ym < 180)
    img[m, :3] = (0.1, 0.1, 0.5)
    im = bpy.data.images.new(name, W, H, alpha=True)
    im.pixels.foreach_set(np.flipud(img).ravel())
    im.pack()
    return im


def render_previews(shirt, body, pc, out_dir):
    out_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = 800, 1000
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.92, 0.92, 0.93, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.7
    scene.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.0
    sun.data.angle = math.radians(20)
    sun.rotation_euler = (math.radians(50), math.radians(15), math.radians(-30))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 70
    scene.collection.objects.link(cam)
    scene.camera = cam

    colors = {"front": (0.95, 0.75, 0.75), "back": (0.75, 0.8, 0.95),
              "sleeve_left": (0.75, 0.92, 0.75), "sleeve_right": (0.95, 0.9, 0.65),
              "neck": (0.85, 0.85, 0.85), "hem_rib": (0.85, 0.85, 0.85),
              "cuff_left": (0.85, 0.85, 0.85), "cuff_right": (0.85, 0.85, 0.85)}
    plain = {m.name: m.copy() for m in shirt.data.materials}
    for m in shirt.data.materials:
        info = pc[m.name]
        nt = m.node_tree
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = grid_image("grid_" + m.name, info["widthMm"], info["heightMm"], colors[m.name])
        nt.links.new(tex.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])

    def shoot(fname, azim_deg, elev_deg=8, dist=2.6, target=(0, 0, -0.33)):
        az, el = math.radians(azim_deg), math.radians(elev_deg)
        tgt = Vector(target)
        cam.location = tgt + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el),
                                     math.sin(el))) * dist
        cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)
        print("render", fname, flush=True)

    shoot("grid_front.png", 0)
    shoot("grid_back.png", 180)
    shoot("grid_side_34.png", 40)
    shoot("grid_chest_close.png", 0, elev_deg=5, dist=1.2, target=(0, 0, -0.2))
    for i, m in enumerate(list(shirt.data.materials)):
        shirt.data.materials[i] = plain[m.name]
    shoot("plain_34.png", -35)
    shoot("plain_back_34.png", 150)


if __name__ == "__main__":
    main()
