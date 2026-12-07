"""Список собранных изделий (футболки, свитшоты) для приложения: src/config/garments/index.json."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
out = []
for f in sorted((root / "src/config/garments").glob("*_*.json")):
    c = json.loads(f.read_text(encoding="utf-8"))
    out.append({"id": f.stem, "product": c.get("product", "tshirt"), "kind": c["kind"], "size": c["size"], "fit": c["fit"],
                "chestHalf": c["measurements"]["chestHalf"], "sleeveBicepHalf": c["measurements"]["sleeveBicepHalf"]})
order = ["XS", "S", "M", "L", "XL"]
out.sort(key=lambda g: (g["product"] != "tshirt", g["product"], g["kind"], order.index(g["size"])))
(root / "src/config/garments/index.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
print("index:", ", ".join(g["id"] for g in out))
