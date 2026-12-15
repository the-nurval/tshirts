import { drawCropped, type PrintImage } from './images'
import type { Crop } from './design'

/**
 * Эффекты «мягкого» DTF: сплошная заливка разбивается на точки или выбивается текстурой,
 * чтобы между краской была видна ткань. Считаются в мм принта, поэтому одинаково выглядят
 * в превью (2 px/мм), в лупе и в файле для печати (300 dpi). Цвета картинки сохраняются — меняется только прозрачность.
 */
export type EffectMode = 'halftone' | 'halftoneSoft' | 'grunge'

export interface PrintEffect {
  mode: EffectMode
  /** Линиатура растра, линий на дюйм. */
  lpi: number
  /** Угол сетки растра, градусы. */
  angle: number
  /**
   * halftone — плотность точки в сплошной заливке (доля краски);
   * halftoneSoft — насколько сильно светлые места уходят в точки;
   * grunge — какую долю краски выбить.
   */
  amount: number
  /** Размер «зерна» потёртости, мм. */
  grainMm: number
  seed: number
}

export const EFFECT_DEFAULTS: Record<EffectMode, PrintEffect> = {
  halftone: { mode: 'halftone', lpi: 35, angle: 22.5, amount: 0.7, grainMm: 1, seed: 1 },
  halftoneSoft: { mode: 'halftoneSoft', lpi: 35, angle: 22.5, amount: 0.6, grainMm: 1, seed: 1 },
  grunge: { mode: 'grunge', lpi: 35, angle: 22.5, amount: 0.3, grainMm: 1, seed: 1 },
}

export const HALFTONE_PRESETS = [
  { id: 'soft', lpi: 25, amount: 0.55 },
  { id: 'medium', lpi: 35, amount: 0.7 },
  { id: 'fine', lpi: 45, amount: 0.8 },
] as const

export const EFFECT_LIMITS = {
  lpi: { min: 15, max: 65, step: 1 },
  angle: { min: 0, max: 90, step: 0.5 },
  amount: { min: 0.05, max: 0.95, step: 0.01 },
  grainMm: { min: 0.3, max: 3, step: 0.1 },
}

/**
 * Принт с эффектом как растровая картинка ppm пикселей на мм.
 * region — участок принта в мм от его левого верхнего угла (для лупы); по умолчанию весь принт.
 */
export function renderWithEffect(
  img: PrintImage,
  widthMm: number,
  heightMm: number,
  effect: PrintEffect,
  ppm: number,
  region = { x: 0, y: 0, w: widthMm, h: heightMm },
  crop?: Crop,
): HTMLCanvasElement {
  const wPx = Math.max(1, Math.round(region.w * ppm))
  const hPx = Math.max(1, Math.round(region.h * ppm))
  const canvas = document.createElement('canvas')
  canvas.width = wPx
  canvas.height = hPx
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || canvas.width !== wPx || canvas.height !== hPx) return canvas
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(ppm, 0, 0, ppm, -region.x * ppm, -region.y * ppm)
  drawCropped(ctx, img, crop, 0, 0, widthMm, heightMm)
  ctx.setTransform(1, 0, 0, 1, 0, 0)

  const data = ctx.getImageData(0, 0, wPx, hPx)
  const px = data.data
  const mmPerPx = 1 / ppm

  if (effect.mode === 'grunge') {
    const noise = makeNoise(effect.seed)
    const g = effect.grainMm
    // fbm ≈ 0.5 ± 0.25; порог сдвигаем так, чтобы amount примерно равнялся доле выбитой площади
    const thr = 0.5 + (effect.amount - 0.5) * 0.55
    const aa = Math.min(0.08, 0.6 * mmPerPx / g)
    for (let j = 0; j < hPx; j++) {
      const y = region.y + (j + 0.5) * mmPerPx
      for (let i = 0; i < wPx; i++) {
        const k = (j * wPx + i) * 4 + 3
        if (px[k] === 0) continue
        const x = region.x + (i + 0.5) * mmPerPx
        const n = noise(x / g, y / g) * 0.55 + noise(x / (g * 3.1), y / (g * 3.1)) * 0.3 + noise(x / (g * 0.45), y / (g * 0.45)) * 0.15
        const keep = clamp01((n - thr) / aa + 0.5)
        px[k] = px[k] * keep
      }
    }
  } else {
    const cell = 25.4 / effect.lpi // мм
    const a = (effect.angle * Math.PI) / 180
    const ca = Math.cos(a) / cell
    const sa = Math.sin(a) / cell
    const pCell = mmPerPx / cell // размер пикселя в долях ячейки
    // ячейка меньше ~2,5 px: точки не различить — показываем среднюю плотность (так глаз и видит)
    const blend = clamp01((pCell - 0.25) / 0.2)
    const w = Math.max(pCell * 1.4, 1e-4)
    const TWO_PI = Math.PI * 2
    const soft = effect.mode === 'halftoneSoft'
    for (let j = 0; j < hPx; j++) {
      const y = region.y + (j + 0.5) * mmPerPx
      for (let i = 0; i < wPx; i++) {
        const idx = (j * wPx + i) * 4
        const alpha = px[idx + 3] / 255
        if (alpha === 0) continue
        let level: number
        if (soft) {
          // сплошные тёмные/насыщенные места остаются сплошными; светлые и полупрозрачные — в точки
          const lum = (0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2]) / 255
          // до светлоты ~0,35 (тёмные и насыщенные цвета) краска сплошная, дальше чем светлее — тем мельче точка
          const tl = clamp01((lum - 0.35) / 0.6)
          level = alpha * (1 - effect.amount * tl * tl * (3 - 2 * tl))
          if (level > 0.97) {
            px[idx + 3] = 255
            continue
          }
        } else {
          level = alpha * effect.amount
        }
        const x = region.x + (i + 0.5) * mmPerPx
        const u = x * ca + y * sa
        const v = -x * sa + y * ca
        // круглая точка, переходящая в «шахматку» при плотности около 50 %
        const s = 0.5 - 0.25 * (Math.cos(TWO_PI * u) + Math.cos(TWO_PI * v))
        const sharp = clamp01((level - s) / w + 0.5)
        px[idx + 3] = 255 * (sharp + (level - sharp) * blend)
      }
    }
  }
  ctx.putImageData(data, 0, 0)
  return canvas
}

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** Гладкий value-noise с зерном seed; значения 0..1. */
function makeNoise(seed: number) {
  const s = (seed * 0x9e3779b1) | 0
  const hash = (x: number, y: number) => {
    let h = (x * 374761393 + y * 668265263 + s) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    h ^= h >>> 16
    return (h >>> 0) / 4294967295
  }
  return (x: number, y: number) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const fx = x - xi
    const fy = y - yi
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const a = hash(xi, yi)
    const b = hash(xi + 1, yi)
    const c = hash(xi, yi + 1)
    const d = hash(xi + 1, yi + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }
}

// Кэш для превью: при перетаскивании принт не пересчитывается.
const cache = new Map<string, HTMLCanvasElement>()
const CACHE_LIMIT = 16

export function effectKey(imageId: string, widthMm: number, heightMm: number, effect: PrintEffect, ppm: number, crop?: Crop) {
  return `${imageId}|${widthMm.toFixed(2)}|${heightMm.toFixed(2)}|${ppm.toFixed(3)}|${JSON.stringify(effect)}|${JSON.stringify(crop ?? null)}`
}

export function cachedEffect(img: PrintImage, widthMm: number, heightMm: number, effect: PrintEffect, ppm: number, crop?: Crop) {
  const key = effectKey(img.id, widthMm, heightMm, effect, ppm, crop)
  let c = cache.get(key)
  if (!c) {
    c = renderWithEffect(img, widthMm, heightMm, effect, ppm, undefined, crop)
    cache.set(key, c)
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  } else {
    cache.delete(key)
    cache.set(key, c)
  }
  return c
}
