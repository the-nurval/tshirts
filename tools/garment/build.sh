#!/usr/bin/env bash
# Пересборка выкроек и 3D-моделей.
#   tools/garment/build.sh            — все модели (мужская и женская, XS–XL)
#   tools/garment/build.sh women_m    — одна модель
# Требуется Python-окружение с Blender (bpy) и triangle, путь — в BPY_PYTHON. JOBS — сколько моделей считать параллельно.
set -euo pipefail
BPY_PYTHON="${BPY_PYTHON:-/opt/bpyenv/bin/python}"
JOBS="${JOBS:-3}"
cd "$(dirname "$0")/../.."
mkdir -p src/config/garments public/models

if [ $# -gt 0 ]; then NAMES=("$@"); else
  NAMES=(); for f in tools/garment/measurements/*.json; do NAMES+=("$(basename "$f" .json)"); done
fi

# Тела-манекены (см. tools/garment/bodies/README.md). Мужские модели на сайте собраны на аватаре CLO
# из купленного файла — он не в репозитории (лицензия), путь задаётся BODY_MEN; без него — тело MakeHuman.
BODY_MEN="${BODY_MEN:-tools/garment/bodies/mh_men.npz}"
BODY_WOMEN="${BODY_WOMEN:-tools/garment/bodies/mh_women.npz}"
export SPACING="${SPACING:-6}" SEW_EXTRA="${SEW_EXTRA:-15}" SETTLE_FRAMES="${SETTLE_FRAMES:-60}"
export CRINKLE_ITERS="${CRINKLE_ITERS:-40}" SEAM_TANGENT="${SEAM_TANGENT:-0}"

build_one() {
  local name="$1" preview=() body="$BODY_MEN" glb="public/models/tshirt_$name.glb" girth=0
  # женское тело шире изделия в бёдрах — ниже талии подгоняем его под обхват изделия (96%)
  case "$name" in *women_*) body="$BODY_WOMEN"; girth="${GIRTH_EASE_WOMEN:-0.96}";; esac
  case "$name" in sweatshirt_*) glb="public/models/$name.glb";; esac
  # превью (сетка, отчёт о растяжении) — только для базовых размеров M
  case "$name" in *_m) preview=(--preview "docs/models/$name");; esac
  python3 tools/garment/pattern.py "tools/garment/measurements/$name.json" "src/config/garments/$name.json" > /dev/null
  BODY="$body" GIRTH_EASE="$girth" "$BPY_PYTHON" tools/garment/build_model.py "tools/garment/measurements/$name.json" \
    "$glb" "${preview[@]}" > "${LOGDIR:-/tmp}/build_$name.log" 2>&1 \
    || { echo "ОШИБКА $name, лог: /tmp/build_$name.log"; return 1; }
  echo "$name: $(grep -E 'зазор швов' "${LOGDIR:-/tmp}/build_$name.log")"
}

for name in "${NAMES[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 1; done
  build_one "$name" &
done
wait
python3 tools/garment/index.py
