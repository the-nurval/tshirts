import { pieceById, pieceReference, printOffsets, rotatedHalfSize, type Design, type PrintItem, type PrintPieceId } from './design'
import { drawPrints } from './printTextures'
import { zoneRect, zonesForPiece } from './zones'

/**
 * Тех. лист для цеха: по странице A4 на каждую деталь с принтами — контур детали с принтами на месте,
 * размерные стрелки (ширина, высота, отступ от опорной точки, от центральной линии) и таблица принтов.
 */

/** A4 при 200 dpi */
const PAGE_W = 1654
const PAGE_H = 2339
const M = 110
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const C = {
  text: '#1c1c1a',
  muted: '#6b6b66',
  border: '#cfcfca',
  piece: '#f7f7f4',
  dim: '#2f6fed',
  zone: '#9a9a94',
}

export interface SpecText {
  title: string
  /** «Заказ А-123» или пусто */
  orderLine: string
  garmentLine: string
  fabricLine: string
  dateLine: string
  /** «Стр. {n} из {total}» */
  pageLine: (n: number, total: number) => string
  pieceName: (p: PrintPieceId) => string
  /** «Файл: front_…png · 102 × 76 мм» */
  fileLine: (p: PrintPieceId) => string
  /** «от горловины» / «от верха рукава» / «от верха детали» */
  refName: (kind: 'neck' | 'sleeveTop' | 'pieceTop') => string
  centreName: string
  columns: { n: string; print: string; size: string; top: string; centre: string; angle: string; effect: string }
  printName: (it: PrintItem) => string
  effectName: (it: PrintItem) => string
  mm: string
  left: string
  right: string
  centred: string
  footer: string
}

export function renderSpecPages(design: Design, fabricColor: string, text: SpecText): HTMLCanvasElement[] {
  const pieces = (Object.keys(design) as PrintPieceId[]).filter((p) => design[p].length > 0)
  return pieces.map((p, i) => renderPage(design, p, fabricColor, text, i + 1, pieces.length))
}

function renderPage(design: Design, pieceId: PrintPieceId, fabricColor: string, text: SpecText, n: number, total: number) {
  const canvas = document.createElement('canvas')
  canvas.width = PAGE_W
  canvas.height = PAGE_H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, PAGE_W, PAGE_H)
  ctx.fillStyle = C.text
  ctx.textBaseline = 'alphabetic'

  // Шапка
  let y = M + 44
  ctx.font = `700 44px ${FONT}`
  ctx.fillText(text.title, M, y)
  ctx.font = `400 28px ${FONT}`
  ctx.fillStyle = C.muted
  ctx.textAlign = 'right'
  ctx.fillText(text.pageLine(n, total), PAGE_W - M, y)
  ctx.textAlign = 'left'
  y += 52
  ctx.fillStyle = C.text
  ctx.font = `400 30px ${FONT}`
  const head = [text.orderLine, text.garmentLine, text.dateLine].filter(Boolean).join('  ·  ')
  ctx.fillText(head, M, y)
  y += 48
  // Цвет ткани с образцом
  ctx.fillStyle = fabricColor
  ctx.strokeStyle = C.border
  ctx.lineWidth = 2
  ctx.fillRect(M, y - 28, 36, 36)
  ctx.strokeRect(M, y - 28, 36, 36)
  ctx.fillStyle = C.text
  ctx.fillText(text.fabricLine, M + 52, y)
  y += 36
  line(ctx, M, y, PAGE_W - M, y, C.border, 2)

  // Деталь и файл
  y += 70
  ctx.font = `700 38px ${FONT}`
  ctx.fillText(text.pieceName(pieceId).toUpperCase(), M, y)
  y += 46
  ctx.font = `400 28px ${FONT}`
  ctx.fillStyle = C.muted
  ctx.fillText(text.fileLine(pieceId), M, y)
  ctx.fillStyle = C.text

  // Таблица внизу: высота по числу принтов
  const items = design[pieceId]
  const ROW = 56
  const tableH = ROW * (items.length + 1) + 24
  const footerH = 60
  const tableY = PAGE_H - M - footerH - tableH

  // Чертёж
  const piece = pieceById(pieceId)
  const ref = pieceReference(piece)
  const area = { x: M + 120, y: y + 90, w: PAGE_W - 2 * M - 240, h: tableY - (y + 90) - 110 }
  const s = Math.min(area.w / piece.widthMm, area.h / piece.heightMm)
  const ox = area.x + (area.w - piece.widthMm * s) / 2
  const oy = area.y
  const X = (mm: number) => ox + mm * s
  const Y = (mm: number) => oy + mm * s

  // Контур детали
  ctx.beginPath()
  piece.outline.forEach(([px, py], i) => (i ? ctx.lineTo(X(px), Y(py)) : ctx.moveTo(X(px), Y(py))))
  ctx.closePath()
  ctx.fillStyle = C.piece
  ctx.fill()
  ctx.strokeStyle = C.text
  ctx.lineWidth = 2.5
  ctx.stroke()

  // Зоны печати — тонким пунктиром
  ctx.setLineDash([10, 8])
  for (const z of zonesForPiece(pieceId)) {
    const r = zoneRect(z)
    ctx.strokeStyle = C.zone
    ctx.lineWidth = 1.5
    ctx.strokeRect(X(r.x), Y(r.y), r.w * s, r.h * s)
  }
  // Центральная линия и линия отсчёта по высоте
  ctx.strokeStyle = C.muted
  ctx.lineWidth = 1.5
  ctx.setLineDash([16, 10])
  line(ctx, X(ref.centreX), Y(0) - 20, X(ref.centreX), Y(piece.heightMm) + 20)
  line(ctx, X(0) - 20, Y(ref.topY), X(piece.widthMm) + 20, Y(ref.topY))
  ctx.setLineDash([])
  ctx.fillStyle = C.dim
  ctx.beginPath()
  ctx.arc(X(ref.centreX), Y(ref.topY), 7, 0, Math.PI * 2)
  ctx.fill()

  // Принты на месте
  const pc = document.createElement('canvas')
  pc.width = Math.ceil(piece.widthMm * s)
  pc.height = Math.ceil(piece.heightMm * s)
  drawPrints(pc.getContext('2d')!, items, s, 0, 0, true)
  ctx.drawImage(pc, ox, oy)
  pc.width = pc.height = 0

  // Размеры каждого принта
  ctx.font = `500 24px ${FONT}`
  items.forEach((it) => {
    const { halfW, halfH } = rotatedHalfSize(it)
    const bx0 = it.cx - halfW
    const bx1 = it.cx + halfW
    const by0 = it.cy - halfH
    const by1 = it.cy + halfH
    ctx.strokeStyle = C.dim
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 5])
    ctx.strokeRect(X(bx0), Y(by0), (bx1 - bx0) * s, (by1 - by0) * s)
    ctx.setLineDash([])
    // ширина — над принтом
    const wy = Y(by0) - 26
    dim(ctx, X(bx0), wy, X(bx1), wy, `${fmtMm(bx1 - bx0)}`)
    // высота — справа
    const hx = X(bx1) + 26
    dim(ctx, hx, Y(by0), hx, Y(by1), `${fmtMm(by1 - by0)}`)
    // от опорной линии до верха принта — у центра принта
    if (Math.abs(by0 - ref.topY) > 0.5) dim(ctx, X(it.cx), Y(ref.topY), X(it.cx), Y(by0), fmtMm(by0 - ref.topY), true)
    // от центральной линии до центра принта — под принтом, чтобы не закрывать его размеры
    if (Math.abs(it.cx - ref.centreX) > 0.5) {
      const cy = Y(by1) + 30
      ctx.strokeStyle = C.dim
      ctx.lineWidth = 1
      line(ctx, X(it.cx), Y(by1), X(it.cx), cy + 8)
      dim(ctx, X(ref.centreX), cy, X(it.cx), cy, fmtMm(Math.abs(it.cx - ref.centreX)), true)
    }
  })
  // Номера принтов — поверх всех линий
  items.forEach((it, i) => {
    const { halfW, halfH } = rotatedHalfSize(it)
    badge(ctx, X(it.cx - halfW) - 4, Y(it.cy - halfH) - 4, String(i + 1))
  })

  // Таблица
  const cols = [
    { k: 'n', w: 0.06 },
    { k: 'print', w: 0.27 },
    { k: 'size', w: 0.16 },
    { k: 'top', w: 0.16 },
    { k: 'centre', w: 0.17 },
    { k: 'angle', w: 0.08 },
    { k: 'effect', w: 0.1 },
  ] as const
  const tw = PAGE_W - 2 * M
  let ty = tableY
  line(ctx, M, ty, PAGE_W - M, ty, C.border, 2)
  ctx.font = `600 24px ${FONT}`
  ctx.fillStyle = C.muted
  let cx = M
  for (const c of cols) {
    ctx.fillText(c.k === 'top' ? text.refName(ref.kind) : text.columns[c.k], cx + 8, ty + 38, c.w * tw - 16)
    cx += c.w * tw
  }
  ty += ROW
  ctx.font = `400 26px ${FONT}`
  ctx.fillStyle = C.text
  items.forEach((it, i) => {
    line(ctx, M, ty, PAGE_W - M, ty, C.border, 1)
    const o = printOffsets(piece, it)
    const ctr = Math.round(o.fromCentreMm)
    const cells: Record<(typeof cols)[number]['k'], string> = {
      n: String(i + 1),
      print: text.printName(it),
      size: `${Math.round(it.widthMm)} × ${Math.round(it.heightMm)} ${text.mm}`,
      top: `${Math.round(o.fromTopMm)} ${text.mm}`,
      centre: ctr === 0 ? text.centred : `${Math.abs(ctr)} ${text.mm} ${ctr < 0 ? text.left : text.right}`,
      angle: Math.round(it.angle) ? `${Math.round(it.angle)}°` : '—',
      effect: text.effectName(it),
    }
    let x = M
    for (const c of cols) {
      ctx.fillText(ellipsize(ctx, cells[c.k], c.w * tw - 16), x + 8, ty + 38)
      x += c.w * tw
    }
    ty += ROW
  })
  line(ctx, M, ty, PAGE_W - M, ty, C.border, 2)

  // Подвал
  ctx.font = `400 24px ${FONT}`
  ctx.fillStyle = C.muted
  ctx.fillText(text.footer, M, PAGE_H - M)
  return canvas
}

function fmtMm(v: number) {
  return `${Math.round(v)}`
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color?: string, w?: number) {
  if (color) ctx.strokeStyle = color
  if (w) ctx.lineWidth = w
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.stroke()
}

/** Размерная линия со стрелками и подписью посередине. */
function dim(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, label: string, dashed = false) {
  ctx.save()
  ctx.strokeStyle = C.dim
  ctx.fillStyle = C.dim
  ctx.lineWidth = 2
  if (dashed) ctx.setLineDash([8, 6])
  line(ctx, x0, y0, x1, y1)
  ctx.setLineDash([])
  const a = Math.atan2(y1 - y0, x1 - x0)
  arrow(ctx, x1, y1, a)
  arrow(ctx, x0, y0, a + Math.PI)
  // подпись на белой плашке
  const mx = (x0 + x1) / 2
  const my = (y0 + y1) / 2
  ctx.font = `600 24px ${FONT}`
  const w = ctx.measureText(label).width + 14
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(mx - w / 2, my - 16, w, 32)
  ctx.fillStyle = C.dim
  ctx.textAlign = 'center'
  ctx.fillText(label, mx, my + 8)
  ctx.textAlign = 'left'
  ctx.restore()
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, a: number) {
  const L = 14
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x - L * Math.cos(a - 0.4), y - L * Math.sin(a - 0.4))
  ctx.lineTo(x - L * Math.cos(a + 0.4), y - L * Math.sin(a + 0.4))
  ctx.closePath()
  ctx.fill()
}

function badge(ctx: CanvasRenderingContext2D, x: number, y: number, label: string) {
  ctx.save()
  ctx.fillStyle = C.dim
  ctx.beginPath()
  ctx.arc(x, y, 18, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 22px ${FONT}`
  ctx.textAlign = 'center'
  ctx.fillText(label, x, y + 8)
  ctx.restore()
}

function ellipsize(ctx: CanvasRenderingContext2D, s: string, w: number) {
  if (ctx.measureText(s).width <= w) return s
  let t = s
  while (t.length > 1 && ctx.measureText(t + '…').width > w) t = t.slice(0, -1)
  return t + '…'
}
