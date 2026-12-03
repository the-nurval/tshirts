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
- `tools/garment/` — генерация выкройки и 3D-модели (Python + Blender), см. [docs/stage0](docs/stage0/README.md)
- `src/config/garment.m.json` — детали выкройки размера M (мм), генерируется
- `public/models/tshirt_m.glb` — 3D-модель футболки, генерируется

## Этапы

- [x] Этап 0. Модель и выкройка
- [x] Этап 1. 3D-просмотр
- [x] Этап 1.5. Инерция ткани при вращении (настройки — `SWAY` в `src/components/clothSway.ts`)
- [ ] Этап 2. Редактор на выкройке
- [ ] Этап 3. Зоны печати
- [ ] Этап 4. Экспорт
