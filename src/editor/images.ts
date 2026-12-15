/**
 * Загруженные картинки принтов. Хранятся вне состояния React: сам файл не меняется,
 * в состоянии лежит только его id.
 */
export interface PrintImage {
  id: string
  name: string
  kind: 'png' | 'svg'
  element: HTMLImageElement
  /** Размер в пикселях (для SVG — размер, с которым он отрисован в <img>). */
  widthPx: number
  heightPx: number
  /** Физический размер по умолчанию, мм. */
  defaultWidthMm: number
  defaultHeightMm: number
  /** Исходный файл — для сохранения дизайна в облако (QR-код на мокапе). */
  file: File
}

import type { Crop } from './design'

const images = new Map<string, PrintImage>()

export function getImage(id: string) {
  return images.get(id)
}

/** Участок картинки в пикселях по обрезке (без обрезки — вся картинка). */
export function cropPx(img: PrintImage, crop?: Crop | null) {
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return { sx: c.x * img.widthPx, sy: c.y * img.heightPx, sw: c.w * img.widthPx, sh: c.h * img.heightPx }
}

/** Рисует картинку с учётом обрезки в прямоугольник (dx, dy, dw, dh). */
export function drawCropped(
  ctx: CanvasRenderingContext2D,
  img: PrintImage,
  crop: Crop | null | undefined,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  if (!crop) {
    ctx.drawImage(img.element, dx, dy, dw, dh)
    return
  }
  const { sx, sy, sw, sh } = cropPx(img, crop)
  ctx.drawImage(img.element, sx, sy, sw, sh, dx, dy, dw, dh)
}

/** Плотность, с которой считаем PNG при загрузке (типичная для DTF). */
export const DEFAULT_PNG_DPI = 300
const MM_PER_INCH = 25.4
const SVG_DEFAULT_WIDTH_MM = 200

export class UnsupportedFileError extends Error {}

export async function loadPrintImage(file: File, id: string): Promise<PrintImage> {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)
  const isPng = file.type === 'image/png' || /\.png$/i.test(file.name)
  if (!isSvg && !isPng) throw new UnsupportedFileError(file.name)

  if (isPng) {
    const element = await loadElement(URL.createObjectURL(file))
    const w = element.naturalWidth
    const h = element.naturalHeight
    const img: PrintImage = {
      id, name: file.name, kind: 'png', element, widthPx: w, heightPx: h,
      defaultWidthMm: (w / DEFAULT_PNG_DPI) * MM_PER_INCH,
      defaultHeightMm: (h / DEFAULT_PNG_DPI) * MM_PER_INCH,
      file,
    }
    images.set(id, img)
    return img
  }

  const text = await file.text()
  const { svgText, widthPx, heightPx, widthMm } = normalizeSvg(text)
  const element = await loadElement(URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' })))
  const physW = widthMm ?? SVG_DEFAULT_WIDTH_MM
  const img: PrintImage = {
    id, name: file.name, kind: 'svg', element, widthPx, heightPx,
    defaultWidthMm: physW,
    defaultHeightMm: (physW * heightPx) / widthPx,
    file,
  }
  images.set(id, img)
  return img
}

function loadElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image()
    el.decoding = 'async'
    el.onload = () => resolve(el)
    el.onerror = () => reject(new UnsupportedFileError(url))
    el.src = url
  })
}

const UNIT_TO_MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 }

/**
 * У SVG может не быть width/height (только viewBox) — тогда браузер не знает его размер.
 * Проставляем явный размер в пикселях с сохранением пропорций и запоминаем физический размер, если он указан в мм/см/дюймах.
 */
function normalizeSvg(text: string) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const svg = doc.documentElement
  if (svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new UnsupportedFileError('svg')
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const parse = (v: string | null) => {
    const m = v?.trim().match(/^([\d.]+)\s*(mm|cm|in|pt|pc|px)?$/)
    return m ? { value: parseFloat(m[1]), unit: m[2] ?? '' } : null
  }
  const w = parse(svg.getAttribute('width'))
  const h = parse(svg.getAttribute('height'))
  let ratio = vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb[3] / vb[2] : w && h ? h.value / w.value : 1
  if (!Number.isFinite(ratio) || ratio <= 0) ratio = 1
  const widthMm = w ? w.value * UNIT_TO_MM[w.unit] : null
  // Растровый размер <img> только задаёт пропорции и чёткость превью; печать рисуется из вектора заново.
  const widthPx = 2048
  const heightPx = Math.max(1, Math.round(widthPx * ratio))
  svg.setAttribute('width', String(widthPx))
  svg.setAttribute('height', String(heightPx))
  if (vb.length !== 4 && w && h) svg.setAttribute('viewBox', `0 0 ${w.value} ${h.value}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  return { svgText: new XMLSerializer().serializeToString(doc), widthPx, heightPx, widthMm }
}
