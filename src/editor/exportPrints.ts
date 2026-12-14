import { fileTag } from './order'
import { rotatedHalfSize, type PrintItem, type PrintPieceId } from './design'
import { drawPrints } from './printTextures'

export const EXPORT_DPI = 300
export const PX_PER_MM = EXPORT_DPI / 25.4

/** Латинские имена деталей для файлов (без пробелов и кириллицы — их не портят ни ОС, ни RIP). */
const FILE_SLUG: Record<PrintPieceId, string> = {
  front: 'front',
  back: 'back',
  sleeve_left: 'sleeve-left',
  sleeve_right: 'sleeve-right',
  hood_left: 'hood-left',
  hood_right: 'hood-right',
}

/** Габарит всех принтов детали в мм (с учётом поворота). */
export function printBounds(items: PrintItem[]) {
  if (items.length === 0) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const it of items) {
    const { halfW, halfH } = rotatedHalfSize(it)
    x0 = Math.min(x0, it.cx - halfW)
    y0 = Math.min(y0, it.cy - halfH)
    x1 = Math.max(x1, it.cx + halfW)
    y1 = Math.max(y1, it.cy + halfH)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function exportFileName(piece: PrintPieceId, widthMm: number, heightMm: number) {
  return `${FILE_SLUG[piece]}_${fileTag()}_${Math.round(widthMm)}x${Math.round(heightMm)}mm_${EXPORT_DPI}dpi.png`
}

export class ExportTooLargeError extends Error {}

/** Сторона файла в пикселях 300 dpi (с допуском, чтобы 1200 px не превращались в 1201 из-за погрешности). */
export function mmToExportPx(mm: number) {
  return Math.max(1, Math.ceil(mm * PX_PER_MM - 1e-6))
}

/**
 * Файл для печати одной детали: прозрачный фон, реальный размер, 300 dpi.
 * Холст обрезан по габариту принтов детали; плотность записана в PNG (pHYs), чтобы RIP сразу видел размер в мм.
 */
export async function renderPiecePng(piece: PrintPieceId, items: PrintItem[]) {
  const b = printBounds(items)
  if (!b) return null
  const widthPx = mmToExportPx(b.w)
  const heightPx = mmToExportPx(b.h)
  const canvas = document.createElement('canvas')
  canvas.width = widthPx
  canvas.height = heightPx
  const ctx = canvas.getContext('2d')
  // Браузер молча отдаёт пустой холст, если он больше, чем позволяет устройство.
  if (!ctx || canvas.width !== widthPx || canvas.height !== heightPx) throw new ExportTooLargeError()
  drawPrints(ctx, items, PX_PER_MM, b.x, b.y, true)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  canvas.width = canvas.height = 0 // освободить память сразу
  if (!blob) throw new ExportTooLargeError()
  const withDpi = await setPngDpi(blob, EXPORT_DPI)
  const widthMm = widthPx / PX_PER_MM
  const heightMm = heightPx / PX_PER_MM
  return { blob: withDpi, name: exportFileName(piece, widthMm, heightMm), widthMm, heightMm, widthPx, heightPx }
}

/** Вставляет в PNG блок pHYs (плотность в точках на метр) сразу после IHDR. */
export async function setPngDpi(png: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await png.arrayBuffer())
  const IHDR_END = 8 + 4 + 4 + 13 + 4
  const ppm = Math.round(dpi / 0.0254)
  const chunk = new Uint8Array(4 + 4 + 9 + 4)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, 9)
  chunk.set([0x70, 0x48, 0x59, 0x73], 4) // 'pHYs'
  view.setUint32(8, ppm)
  view.setUint32(12, ppm)
  chunk[16] = 1 // единицы — метры
  view.setUint32(17, crc32(chunk.subarray(4, 17)))
  return new Blob([bytes.subarray(0, IHDR_END), chunk, bytes.subarray(IHDR_END)], { type: 'image/png' })
}

let crcTable: Uint32Array | null = null
export function crc32(data: Uint8Array) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
