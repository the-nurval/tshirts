"""Построение плоской выкройки футболки по меркам (мм).

Система координат выкройки: x вправо, y вниз, мм.
Каждая деталь — замкнутый контур из именованных сегментов (полилиний).
Используется и скриптом сборки 3D-модели (Blender), и для генерации конфига приложения.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

DENSE = 240  # точек на кривую при дискретизации


def bezier(p0, p1, p2, p3, n=DENSE):
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        x = u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def line(a, b):
    return [tuple(a), tuple(b)]


def polylen(pts):
    return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


def mirror_x(pts):
    return [(-x, y) for x, y in pts]


def resample(pts, n):
    """Равномерно по длине: n интервалов, n+1 точка (концы сохраняются)."""
    cum = [0.0]
    for i in range(len(pts) - 1):
        cum.append(cum[-1] + math.dist(pts[i], pts[i + 1]))
    total = cum[-1]
    out = []
    j = 0
    for k in range(n + 1):
        target = total * k / n
        while j < len(pts) - 2 and cum[j + 1] < target:
            j += 1
        seg = cum[j + 1] - cum[j]
        t = 0.0 if seg == 0 else (target - cum[j]) / seg
        t = min(max(t, 0.0), 1.0)
        out.append((pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t,
                    pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t))
    return out


def neckline(half_w, drop):
    """Горловина от левой плечевой точки через центр к правой (как четверти эллипса)."""
    k = 0.5523
    right = bezier((0, drop), (k * half_w, drop), (half_w, k * drop), (half_w, 0))
    left = list(reversed(mirror_x(right)))
    return left + right[1:]


def torso(m, neck_drop):
    hw = m["neckWidth"] / 2
    sp = (m["shoulderWidth"] / 2, m["shoulderSlope"])
    ua = (m["chestHalf"] / 2, m["armholeDepth"])
    hem_y = m["bodyLength"]
    if m["fit"] == "fitted":
        # втачной рукав: пройма уходит вниз почти вертикально и закругляется к подмышке
        depth = ua[1] - sp[1]
        armhole_r = bezier(sp, (sp[0] - 6, sp[1] + 0.45 * depth), (ua[0] - 0.55 * (ua[0] - sp[0]) - 18, ua[1]), ua)
        # приталенный бок: от подмышки к талии и снова чуть шире к низу
        hem_x = m["hemHalf"] / 2
        waist_x, waist_y = m["waistHalf"] / 2, m["waistFromTop"]
        upper = bezier(ua, (ua[0], ua[1] + 0.4 * (waist_y - ua[1])), (waist_x, waist_y - 0.4 * (waist_y - ua[1])),
                       (waist_x, waist_y))
        lower = bezier((waist_x, waist_y), (waist_x, waist_y + 0.4 * (hem_y - waist_y)),
                       (hem_x, hem_y - 0.4 * (hem_y - waist_y)), (hem_x, hem_y))
        side_r = upper + lower[1:]
    else:
        armhole_r = bezier(sp, (sp[0] + 2, sp[1] + 110), (ua[0] - 14, ua[1] - 30), ua)
        hem_x = ua[0]
        side_r = line(ua, (ua[0], hem_y))
    segs = [
        ("neck", neckline(hw, neck_drop)),
        ("shoulder_r", line((hw, 0), sp)),
        ("armhole_r", armhole_r),
        ("side_r", side_r),
        ("hem", line((hem_x, hem_y), (-hem_x, hem_y))),
        ("side_l", list(reversed(mirror_x(side_r)))),
        ("armhole_l", list(reversed(mirror_x(armhole_r)))),
        ("shoulder_l", line((-sp[0], sp[1]), (-hw, 0))),
    ]
    return segs


def sleeve(m, cap_h):
    b = m["sleeveBicepHalf"]
    c = m["sleeveOpeningHalf"]
    length = m["sleeveLength"]
    cap_r = bezier((0, 0), (0.38 * b, 0), (0.62 * b, 0.72 * cap_h), (b, cap_h))
    cap_l = list(reversed(mirror_x(cap_r)))
    return [
        ("cap_l", cap_l),            # от левой подмышки к верху оката
        ("cap_r", cap_r),            # от верха оката к правой подмышке
        ("underarm_r", line((b, cap_h), (c, length))),
        ("cuff", line((c, length), (-c, length))),
        ("underarm_l", line((-c, length), (-b, cap_h))),
    ]


def solve_cap_height(m, armhole_len):
    lo, hi = 1.0, m["sleeveLength"] - 40
    for _ in range(60):
        mid = (lo + hi) / 2
        cap = dict(sleeve(m, mid))["cap_r"]
        if polylen(cap) < armhole_len:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def rib_band(length, height, split):
    """Рибана-кольцо (низ, манжета): прямоугольник length × height. Верхний край пришивается к изделию
    (split — делить ли его пополам: перед/спинка), боковые края сшиваются между собой."""
    top = [("top_a", line((0, 0), (length / 2, 0))), ("top_b", line((length / 2, 0), (length, 0)))] if split \
        else [("top", line((0, 0), (length, 0)))]
    return top + [
        ("end_r", line((length, 0), (length, height))),
        ("bottom", line((length, height), (0, height))),
        ("end_l", line((0, height), (0, 0))),
    ]


def is_sweatshirt(m):
    return m.get("product") == "sweatshirt"


def build(m):
    front = torso(m, m["neckDropFront"])
    back = torso(m, m["neckDropBack"])
    armhole_len = polylen(dict(front)["armhole_r"])
    cap_h = solve_cap_height(m, armhole_len)
    slv = sleeve(m, cap_h)
    neck_len = polylen(dict(front)["neck"]) + polylen(dict(back)["neck"])
    extra = {}
    if is_sweatshirt(m):
        extra["hem_rib"] = rib_band(m["hemRibLength"], m["hemRibHeight"], split=True)
        extra["cuff"] = rib_band(m["cuffLength"], m["cuffHeight"], split=False)
    return {
        **extra,
        "front": front,
        "back": back,
        "sleeve": slv,
        "capHeight": cap_h,
        "neckLength": neck_len,
    }


def outline(segs):
    pts = []
    for _, s in segs:
        pts.extend(s[:-1])
    return pts


def bbox(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)



def piece_config(pid, name, segs, landmarks, printable=True):
    pts = []
    for _, s in segs:
        n = max(1, round(polylen(s) / 4.0))
        pts.extend(resample(s, n)[:-1])
    x0, y0, x1, y1 = bbox(pts)
    tr = lambda p: [round(p[0] - x0, 1), round(p[1] - y0, 1)]
    return {
        "id": pid,
        "name": name,
        "material": pid,
        "printable": printable,
        "widthMm": round(x1 - x0, 1),
        "heightMm": round(y1 - y0, 1),
        "outline": [tr(p) for p in pts],
        "landmarks": {k: tr(v) for k, v in landmarks.items()},
        "patternOrigin": [round(-x0, 1), round(-y0, 1)],
    }


def garment_config(m):
    p = build(m)
    rib = [("rib", [(0, 0), (p["neckLength"], 0), (p["neckLength"], m["neckRibHeight"]),
                    (0, m["neckRibHeight"]), (0, 0)])]
    sleeve_lm = {"capTop": (0, 0), "cuffCenter": (0, m["sleeveLength"])}
    return {
        "kind": m["kind"],
        "product": m.get("product", "tshirt"),
        "size": m["size"],
        "fit": m["fit"],
        "units": "mm",
        "comment": "Сгенерировано tools/garment/pattern.py. Координаты в мм от левого верхнего угла габарита детали; ось y вниз.",
        "measurements": m,
        "pieces": [
            piece_config("front", "Перед", p["front"], {
                "neckCenter": (0, m["neckDropFront"]),
            }),
            piece_config("back", "Спинка", p["back"], {
                "neckCenter": (0, m["neckDropBack"]),
            }),
            piece_config("sleeve_left", "Рукав левый", p["sleeve"], sleeve_lm),
            piece_config("sleeve_right", "Рукав правый", p["sleeve"], sleeve_lm),
            piece_config("neck", "Горловина", rib, {}, printable=False),
        ] + ([
            piece_config("hem_rib", "Рибана низа", p["hem_rib"], {}, printable=False),
            piece_config("cuff_left", "Манжета левая", p["cuff"], {}, printable=False),
            piece_config("cuff_right", "Манжета правая", p["cuff"], {}, printable=False),
        ] if is_sweatshirt(m) else []),
    }


if __name__ == "__main__":
    import sys
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    m = json.loads(src.read_text(encoding="utf-8"))
    cfg = garment_config(m)
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    p = build(m)
    print(f"cap height {p['capHeight']:.1f} mm, neck length {p['neckLength']:.1f} mm")
    for pc in cfg["pieces"]:
        print(pc["id"], pc["widthMm"], "x", pc["heightMm"], "mm,", len(pc["outline"]), "pts")
