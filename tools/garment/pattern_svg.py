"""Чертёж выкройки из конфига: все детали на одном листе, 1 единица SVG = 1 мм.

Запуск: python3 tools/garment/pattern_svg.py src/config/garment.m.json docs/stage0/pattern_m.svg
"""
import json
import sys
from pathlib import Path

GAP = 60


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    layout = [["front", "back"], ["sleeve_left", "sleeve_right"], ["neck"]]
    pieces = {p["id"]: p for p in cfg["pieces"]}
    parts, y = [], GAP + 40
    width = 0
    for row in layout:
        x = GAP
        row_h = 0
        for pid in row:
            p = pieces[pid]
            pts = " ".join(f"{px + x:.1f},{py + y:.1f}" for px, py in p["outline"])
            fill = "#f3f1ec" if p["printable"] else "#e4e4e4"
            parts.append(f'<polygon points="{pts}" fill="{fill}" stroke="#222" stroke-width="1.5"/>')
            ox, oy = p["patternOrigin"]
            if p["printable"]:
                parts.append(f'<line x1="{x + ox}" y1="{y}" x2="{x + ox}" y2="{y + p["heightMm"]}" '
                             f'stroke="#c33" stroke-width="1" stroke-dasharray="8 6"/>')
            for name, (lx, ly) in p["landmarks"].items():
                parts.append(f'<circle cx="{x + lx}" cy="{y + ly}" r="4" fill="#c33"/>')
            cy = y + min(p["heightMm"] / 2, p["heightMm"] - 10)
            parts.append(f'<text x="{x + p["widthMm"] / 2}" y="{cy}" font-size="{22 if p["heightMm"] > 60 else 14}" '
                         f'text-anchor="middle" font-family="sans-serif">{p["name"]}</text>')
            parts.append(f'<text x="{x + p["widthMm"] / 2}" y="{cy + (28 if p["heightMm"] > 60 else -18)}" '
                         f'font-size="16" fill="#555" text-anchor="middle" font-family="sans-serif">'
                         f'{p["widthMm"]:.0f} × {p["heightMm"]:.0f} мм</text>')
            x += p["widthMm"] + GAP
            row_h = max(row_h, p["heightMm"])
        width = max(width, x)
        y += row_h + GAP
    title = (f'<text x="{GAP}" y="34" font-size="22" font-family="sans-serif">Выкройка футболки, размер '
             f'{cfg["size"]} ({cfg["fit"]}), без припусков. Масштаб 1:1, мм.</text>'
             f'<text x="{GAP}" y="64" font-size="18" fill="#555" font-family="sans-serif">'
             f'Красный пунктир — центральная линия, точки — ориентиры (центр горловины, верх оката, центр низа рукава).</text>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}mm" height="{y}mm" '
           f'viewBox="0 0 {width} {y}"><rect width="100%" height="100%" fill="#fff"/>{title}'
           + "".join(parts) + "</svg>")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(svg, encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
