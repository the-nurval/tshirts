# Тела-манекены для симуляции

Тело задаётся переменной `BODY=путь.npz` при запуске `build_model.py`. Без неё — старый манекен из колец.
Формат npz: `verts` (м, Z вверх, лицом к −Y, основание шеи в нуле), `faces`, `joint` (x, z плечевого сустава),
`arm_angle` (угол руки от вертикали в исходной позе, градусы).

`mh_men.npz` — мужское тело MakeHuman (MPFB2, лицензия CC0). Как получено:

```bash
git clone --depth 1 https://github.com/makehumancommunity/mpfb2.git /tmp/mpfb2
D=/tmp/mpfb2/src/mpfb/data
python3 mhbody.py $D 1 0.5 0.5 male.npz          # пол (1 — муж.), вес, мышцы
python3 armaxis.py male.npz 0.686 0.045          # ось руки: угол и сустав
python3 norm.py male.npz mh_men.npz 0.686 0.186 0.582 45.9   # шея z, сустав x z, угол
```

Режимы сборки с телом: `SEW_EXTRA` — шить с рукой выше на N°, потом опустить; `SETTLE_FRAMES` — «успокоение»
в конце; `CRINKLE_ITERS` — точечное разглаживание заломов; `SPACING` — шаг сетки, мм.
