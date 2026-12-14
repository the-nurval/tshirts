# Конструктор принтов на футболке (MVP)

Веб-приложение для DTF-типографии: принт размещается на плоской выкройке в реальном размере (мм)
и сразу виден на 3D-модели футболки.

Стек: Vite + React + TypeScript, Three.js (@react-three/fiber, drei), Fabric.js v6. Без бэкенда.

## Онлайн-версия

https://the-nurval.github.io/tshirts/ — обновляется автоматически после каждого пуша в `main` (GitHub Actions → GitHub Pages).

## Запуск

Нужен Node.js 20+.

```bash
npm install
npm run dev
```

Откройте адрес из консоли (обычно http://localhost:5173). Чтобы открыть с телефона в той же Wi-Fi сети:
`npm run dev -- --host`, затем адрес вида `http://192.168.x.x:5173`.

Сборка для публикации: `npm run build` → папка `dist/` (статические файлы, бэкенд не нужен).

## Структура

- `src/` — приложение (React + Three.js), тексты интерфейса в `src/i18n/`
- `src/editor/` — состояние принтов (мм), загрузка PNG/SVG, текстуры деталей для 3D
- `tools/garment/` — генерация выкройки и 3D-модели (Python + Blender), см. [docs/stage0](docs/stage0/README.md)
- `tools/garment/measurements/{men,women}_{xs,s,m,l,xl}.json` — размерная сетка (мм): мужская оверсайз, женская приталенная
- `src/config/garments/*.json` — детали выкройки каждого размера (мм) и список `index.json`, генерируются
- `public/models/tshirt_{men,women}_{xs..xl}.glb` — 3D-модели, генерируются (грузятся по требованию)

Пересобрать все модели: `./tools/garment/build.sh` (≈20 мин), одну: `./tools/garment/build.sh women_m`.

## Этапы

- [x] Этап 0. Модель и выкройка
- [x] Этап 1. 3D-просмотр
- [x] Этап 1.5. Инерция ткани при вращении (настройки — `SWAY` в `src/components/clothSway.ts`)
- [x] Этап 2. Редактор на выкройке (Fabric.js, мм; PNG считается по 300 dpi; сглаженная модель)
- [x] Этап 3. Зоны печати (размеры и положение — `src/config/printZones.json`, отдельно для мужской и женской)
- [x] Этап 4. Экспорт (PNG 300 dpi по деталям, мокап PNG)
- [x] Мокап-лист: виды со сторон с принтами + сводка (`src/editor/mockupSheet.ts`)
- [x] Эффекты мягкого DTF: растр, растр по переходам, потёртость (`src/editor/effects.ts`)
- [x] Женская футболка и размеры XS–XL (принт сохраняет мм при смене размера, кнопка «Масштабировать принт»)
- [x] Номер заказа в файлах, «По центру», «Уменьшить до качественного размера», запоминание футболки и цвета, зоны на 3D
- [x] ZIP для заказа: файлы, отступы (placement.txt), мокап-лист (`src/editor/zip.ts`)
- [x] Качество PNG по размеру печати (`src/editor/quality.ts`) и ввод размеров и отступов числами
- [x] Перетаскивание принта прямо на 3D (`src/components/PrintDrag3D.tsx`)
- [x] Горячие клавиши и отмена действий (50 шагов; список — клавиша «?» в редакторе)
- [ ] Подсветка принта при наведении на 3D: рамка и подпись «деталь · размер»
- [ ] Женская фигура на 3D: грудь, талия, бёдра (`tools/garment/build_model.py`, профиль fitted)
- [ ] Реализм, этап 1: свет с объёмом на белой ткани, материал хлопка, фактура трикотажа (`src/components/fabricNormal.ts`)
- [x] Свитшот мужской XS–XL: рибана на манжетах и низе; женский свитшот — позже
- [x] Свитшот мужской — модель и выкройки из образца CLO (`tools/garment/clo_import.py`, OBJ в репозиторий не кладём: `CLO_SWEATSHIRT_OBJ=… tools/garment/build.sh sweatshirt_men_m`), размеры XS–XL — пропорционально по груди
- [x] Футболка мужская — купленная модель CLO «TShirt Short Sleeve - Basics» (gltf thick; исходники — в закрытом репозитории the-nurval/tshirts-sources, на сайт не кладём): `CLO_TSHIRT_OBJ=…/TShirt Short Sleeve_gltf_thick.gltf tools/garment/build.sh men_m` (`TEE_SIM=1` — старая сборка симуляцией), размеры XS–XL — пропорционально по груди
- [x] Футболка женская — купленная модель CLO «Women T-Shirt» (gltf thick, там же): `CLO_WTSHIRT_OBJ=…/Women T-Shirt_gltf_thick.gltf tools/garment/build.sh women_m` (`WTEE_SIM=1` — старая сборка симуляцией), размеры XS–XL — пропорционально по груди
