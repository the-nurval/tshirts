import type { PrintItem } from './design'
import { getImage } from './images'

const MM_PER_INCH = 25.4
/**
 * Сколько dpi нужно для «хорошо» при данном размере принта (длинная сторона, мм).
 * Мелкий принт мало пикселей и требует: до 80 мм хватает 150 dpi; от 250 мм нужно 200; между — плавно.
 */
const SMALL_MM = 80
const LARGE_MM = 250
const SMALL_DPI = 150
const LARGE_DPI = 200
/** Ниже этой доли от нужного — «будет мутно». */
const POOR_RATIO = 0.75

export function requiredDpi(longSideMm: number) {
  const t = Math.min(1, Math.max(0, (longSideMm - SMALL_MM) / (LARGE_MM - SMALL_MM)))
  return SMALL_DPI + t * (LARGE_DPI - SMALL_DPI)
}

export type QualityLevel = 'good' | 'ok' | 'poor'

export type PrintQuality =
  | { kind: 'vector' }
  | {
      kind: 'raster'
      /** Фактическая плотность при текущем размере */
      dpi: number
      level: QualityLevel
      /** Самый большой размер (с теми же пропорциями), при котором ещё «хорошо» */
      maxGoodWidthMm: number
      maxGoodHeightMm: number
    }

function dpiAt(widthPx: number, heightPx: number, wMm: number, hMm: number) {
  return Math.min(widthPx / (wMm / MM_PER_INCH), heightPx / (hMm / MM_PER_INCH))
}

export function printQuality(item: PrintItem): PrintQuality | null {
  const img = getImage(item.imageId)
  if (!img) return null
  if (img.kind === 'svg') return { kind: 'vector' }
  // Обрезанная картинка — меньше пикселей на тот же размер
  const pxW = img.widthPx * (item.crop?.w ?? 1)
  const pxH = img.heightPx * (item.crop?.h ?? 1)
  const dpi = dpiAt(pxW, pxH, item.widthMm, item.heightMm)
  const need = requiredDpi(Math.max(item.widthMm, item.heightMm))
  const level: QualityLevel = dpi >= need ? 'good' : dpi >= need * POOR_RATIO ? 'ok' : 'poor'
  // Ищем множитель размера k, при котором dpi ровно равен нужному (dpi падает с ростом k, порог растёт — решение одно).
  let lo = 0.001
  let hi = 1000
  for (let i = 0; i < 60; i++) {
    const k = Math.sqrt(lo * hi)
    const w = item.widthMm * k
    const h = item.heightMm * k
    if (dpiAt(pxW, pxH, w, h) >= requiredDpi(Math.max(w, h))) lo = k
    else hi = k
  }
  return { kind: 'raster', dpi, level, maxGoodWidthMm: item.widthMm * lo, maxGoodHeightMm: item.heightMm * lo }
}
