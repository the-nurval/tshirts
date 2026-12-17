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

# Тела-манекены (см. tools/garment/bodies/README.md) — для моделей, которые собираются симуляцией (женские;
# мужские с TEE_SIM=1). Аватар CLO из купленного файла не в репозитории (лицензия), путь — BODY_MEN; без него — MakeHuman.
BODY_MEN="${BODY_MEN:-tools/garment/bodies/mh_men.npz}"
BODY_WOMEN="${BODY_WOMEN:-tools/garment/bodies/mh_women.npz}"
export SPACING="${SPACING:-6}" SEW_EXTRA="${SEW_EXTRA:-15}" SETTLE_FRAMES="${SETTLE_FRAMES:-60}"
export CRINKLE_ITERS="${CRINKLE_ITERS:-40}" SEAM_TANGENT="${SEAM_TANGENT:-0}"

build_one() {
  local name="$1" preview=() body="$BODY_MEN" glb="public/models/tshirt_$name.glb" girth=0
  # мужские свитшот и футболка и женская футболка — готовые модели из CLO (tools/garment/clo_import.py), пути
  # к OBJ/glTF — CLO_SWEATSHIRT_OBJ, CLO_TSHIRT_OBJ и CLO_WTSHIRT_OBJ (в репозиторий не кладём); толстовки — только
  # из CLO: CLO_HOODIE_OBJ (M020), CLO_HOODIE_ZIP_OBJ (M023) и CLO_WHOODIE_OBJ (женская, реглан); женская оверсайз — CLO_WHOODIE_OVERSIZE_OBJ; женская на молнии — CLO_WHOODIE_ZIP_OBJ (Parte_4); шоппер — CLO_BAG_OBJ («Daily Bag»);
  # SWEAT_SIM=1 / TEE_SIM=1 / WTEE_SIM=1 — собрать по-старому, симуляцией по меркам
  local clo_obj="" clo_glb=""
  case "$name" in
    hoodie_zip_men_*) clo_obj="${CLO_HOODIE_ZIP_OBJ:--}" clo_glb="public/models/$name.glb";;
    hoodie_men_*) clo_obj="${CLO_HOODIE_OBJ:--}" clo_glb="public/models/$name.glb";;
    bag_*) clo_obj="${CLO_BAG_OBJ:--}" clo_glb="public/models/$name.glb";;
    hoodie_zip_women_*) clo_obj="${CLO_WHOODIE_ZIP_OBJ:--}" clo_glb="public/models/$name.glb";;
    hoodie_oversize_women_*) clo_obj="${CLO_WHOODIE_OVERSIZE_OBJ:--}" clo_glb="public/models/$name.glb";;
    hoodie_women_*) clo_obj="${CLO_WHOODIE_OBJ:--}" clo_glb="public/models/$name.glb";;
    sweatshirt_men_*) [ "${SWEAT_SIM:-0}" != 1 ] && clo_obj="${CLO_SWEATSHIRT_OBJ:--}" clo_glb="public/models/$name.glb";;
    men_*) [ "${TEE_SIM:-0}" != 1 ] && clo_obj="${CLO_TSHIRT_OBJ:--}" clo_glb="public/models/tshirt_$name.glb";;
    women_*) [ "${WTEE_SIM:-0}" != 1 ] && clo_obj="${CLO_WTSHIRT_OBJ:--}" clo_glb="public/models/tshirt_$name.glb";;
  esac
  if [ -n "$clo_obj" ]; then
    if [ "$clo_obj" = - ]; then echo "$name: пропущен (нужен путь к OBJ из CLO)"; return 0; fi
    local chest; chest=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['chestHalf'])" "tools/garment/measurements/$name.json")
    "$BPY_PYTHON" tools/garment/clo_import.py "$clo_obj" "$name" "$chest" "/tmp/clo_$name.glb" \
      "src/config/garments/$name.json" > "${LOGDIR:-/tmp}/build_$name.log" 2>&1 \
      && node tools/garment/slim.mjs "/tmp/clo_$name.glb" "$clo_glb" \
      || { echo "ОШИБКА $name, лог: ${LOGDIR:-/tmp}/build_$name.log"; return 1; }
    echo "$name: из CLO"; return 0
  fi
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
# мужская толстовка без молнии и женская на молнии собираются из двух моделей
node tools/garment/combine_hoodies.mjs
python3 tools/garment/index.py
