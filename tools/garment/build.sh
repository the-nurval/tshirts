#!/usr/bin/env bash
# Пересборка выкройки, чертежа и 3D-модели для размера (по умолчанию m).
# Требуется Python-окружение с Blender (bpy) и triangle, путь — в BPY_PYTHON.
set -euo pipefail
SIZE="${1:-m}"
BPY_PYTHON="${BPY_PYTHON:-/opt/bpyenv/bin/python}"
cd "$(dirname "$0")/../.."
python3 tools/garment/pattern.py "tools/garment/measurements/${SIZE}.json" "src/config/garment.${SIZE}.json"
python3 tools/garment/pattern_svg.py "src/config/garment.${SIZE}.json" "docs/stage0/pattern_${SIZE}.svg"
"$BPY_PYTHON" tools/garment/build_model.py "tools/garment/measurements/${SIZE}.json" \
  "public/models/tshirt_${SIZE}.glb" --preview docs/stage0
