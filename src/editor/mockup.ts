import { activeGarment, garmentSlug } from '../config/garment'

/** Ракурс для листа мокапа. toward — к какому рукаву развернуть боковые и 3/4 виды. */
export type MockupView =
  | { kind: 'front' | 'back' }
  | { kind: 'side' | 'quarterFront' | 'quarterBack'; toward: 'sleeve_left' | 'sleeve_right' }

/**
 * Съёмка 3D-модели с заданных ракурсов. Функцию регистрирует компонент внутри <Canvas> (см. Viewer3D):
 * каждый вид рендерится в свой холст размером w×h с прозрачным фоном.
 */
export const mockup: {
  renderViews: ((views: MockupView[], w: number, h: number) => HTMLCanvasElement[]) | null
} = { renderViews: null }

export function mockupFileName(date = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `mockup_${garmentSlug(activeGarment())}_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.png`
}
