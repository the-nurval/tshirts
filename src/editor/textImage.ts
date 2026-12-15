import { newId } from './design'
import { loadPrintImage } from './images'
import { renderTextSvg, type TextSpec } from './text'

/** Размер SVG надписи в его пикселях (картинка при загрузке приводится к ширине 2048 — нам нужен исходный). */
const pxSize = new Map<string, { widthPx: number; heightPx: number }>()

/** Собирает картинку принта из надписи и возвращает её id и исходный размер SVG. */
export async function buildTextImage(spec: TextSpec) {
  const r = await renderTextSvg(spec)
  const imageId = newId('img')
  await loadPrintImage(new File([r.svg], 'text.svg', { type: 'image/svg+xml' }), imageId)
  const size = { widthPx: r.widthPx, heightPx: r.heightPx }
  pxSize.set(imageId, size)
  return { imageId, ...size }
}

/** Исходный размер SVG надписи; для открытого по QR-коду дизайна — собираем заново (результат тот же). */
export async function textPxSize(imageId: string, spec: TextSpec) {
  const known = pxSize.get(imageId)
  if (known) return known
  const r = await renderTextSvg(spec)
  const size = { widthPx: r.widthPx, heightPx: r.heightPx }
  pxSize.set(imageId, size)
  return size
}
