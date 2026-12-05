import { activeGarment, garmentSlug } from '../config/garment'
/** Снимок текущего 3D-вида. Функцию регистрирует компонент внутри <Canvas> (см. Viewer3D). */
export const mockup: { capture: ((longSidePx: number) => Promise<Blob | null>) | null } = { capture: null }

export const MOCKUP_LONG_SIDE_PX = 2048

export function mockupFileName(date = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `mockup_${garmentSlug(activeGarment())}_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.png`
}
