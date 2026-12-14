import { activeGarment } from '../config/garment'
import { PRINT_PIECE_IDS, pieceById, printOffsets, type Design, type PrintPieceId } from './design'
import { mockup, type MockupView } from './mockup'
import qrcode from 'qrcode-generator'

/** Лист мокапа: всегда 3:2. */
export const SHEET_W = 3600
export const SHEET_H = 2400
const PAD = 72
const GAP = 32
/** Подпись под видом */
const CAPTION_H = 88
const STRIP_MIN_H = 300

const C = {
  sheet: '#ffffff',
  cell: '#f1f1ee',
  text: '#1c1c1a',
  muted: '#6b6b66',
  border: '#dcdcd8',
}
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

export type SheetViewId = 'front' | 'quarterFront' | 'sideLeft' | 'sideRight' | 'quarterBack' | 'back'

/** Тексты листа — из словаря интерфейса. */
export interface SheetText {
  views: Record<SheetViewId, string>
  garment: string
  /** «Заказ А-123 Иванов» или пусто */
  orderLine: string
  prints: string
  files: string
  /** «Женская M · приталенная» */
  garmentLine: string
  /** «Ткань #FFFFFF» */
  fabricLine: string
  /** Строка о принте: «Перед — 102 × 76 мм, 80 мм от горловины, по центру, растр» */
  printLine: (piece: PrintPieceId, i: number) => string
  /** «3 файла PNG, 300 dpi» */
  filesLine: string
  dateLine: string
  noPrints: string
  /** Заголовок над QR-кодом: «Открыть дизайн» */
  qrTitle: string
}

/** Сторона QR-кода на листе, px: на листе A4 — около 26 мм, телефон уверенно читает. */
const QR_SIDE = 320
/** Ширина колонки с QR-кодом в полосе информации */
const QR_COL = QR_SIDE

/**
 * Какие виды снимать: принт на переде — перед и 3/4 спереди, на спинке — спинка и 3/4 сзади,
 * на рукаве — профиль с его стороны. 3/4 разворачиваем к рукаву с принтом.
 */
export function sheetViews(design: Design): { id: SheetViewId; view: MockupView }[] {
  const has = (p: PrintPieceId) => design[p].length > 0
  // сбоку видно и рукав, и капюшон с той же стороны
  const left = has('sleeve_left') || has('hood_left')
  const right = has('sleeve_right') || has('hood_right')
  // 3/4 спереди — к левому рукаву, если на нём принт или на обоих пусто; 3/4 сзади — к правому, если принт только на нём или на обоих.
  const qFront = left || !right ? 'sleeve_left' : 'sleeve_right'
  const qBack = right ? 'sleeve_right' : 'sleeve_left'
  const out: { id: SheetViewId; view: MockupView }[] = []
  const front = has('front') || !(has('back') || left || right)
  if (front) out.push({ id: 'front', view: { kind: 'front' } }, { id: 'quarterFront', view: { kind: 'quarterFront', toward: qFront } })
  if (left) out.push({ id: 'sideLeft', view: { kind: 'side', toward: 'sleeve_left' } })
  if (right) out.push({ id: 'sideRight', view: { kind: 'side', toward: 'sleeve_right' } })
  if (has('back')) out.push({ id: 'quarterBack', view: { kind: 'quarterBack', toward: qBack } }, { id: 'back', view: { kind: 'back' } })
  return out
}

interface Rect { x: number; y: number; w: number; h: number }

/** Раскладка: до 4 видов — в один ряд, 5 — сетка 3×2 с информацией в шестой клетке, 6 — 3×2. Информация — полосой внизу. */
function layout(n: number, stripH: number): { cells: Rect[]; info: Rect; infoInCell: boolean } {
  const innerW = SHEET_W - 2 * PAD
  if (n === 5) {
    const cw = (innerW - 2 * GAP) / 3
    const ch = (SHEET_H - 2 * PAD - GAP) / 2
    const cells = Array.from({ length: 6 }, (_, i) => ({ x: PAD + (i % 3) * (cw + GAP), y: PAD + Math.floor(i / 3) * (ch + GAP), w: cw, h: ch }))
    return { cells: cells.slice(0, 5), info: cells[5], infoInCell: true }
  }
  const info = { x: PAD, y: SHEET_H - PAD - stripH, w: innerW, h: stripH }
  const areaH = info.y - GAP - PAD
  const cols = n <= 4 ? n : 3
  const rows = Math.ceil(n / cols)
  const cw = (innerW - (cols - 1) * GAP) / cols
  const ch = (areaH - (rows - 1) * GAP) / rows
  const cells = Array.from({ length: n }, (_, i) => ({ x: PAD + (i % cols) * (cw + GAP), y: PAD + Math.floor(i / cols) * (ch + GAP), w: cw, h: ch }))
  return { cells, info, infoInCell: false }
}

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, radius: number) {
  ctx.beginPath()
  ctx.roundRect(r.x, r.y, r.w, r.h, radius)
}

/** Перенос строки по ширине */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (ctx.measureText(next).width > maxW && line) {
      lines.push(line)
      line = w
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

interface InfoBlock { title: string; lines: string[]; swatch?: string }

function infoBlocks(design: Design, fabricColor: string, text: SheetText): InfoBlock[] {
  const prints: string[] = []
  for (const p of PRINT_PIECE_IDS) design[p].forEach((_, i) => prints.push(text.printLine(p, i)))
  return [
    { title: text.garment, lines: [...(text.orderLine ? [text.orderLine] : []), text.garmentLine, text.fabricLine], swatch: fabricColor },
    { title: text.prints, lines: prints.length ? prints : [text.noPrints] },
    { title: text.files, lines: [text.filesLine, text.dateLine] },
  ]
}

const TITLE_SIZE = 30
const LINE_SIZE = 38
const LINE_H = 52

/** Высота информационного блока, если он полосой внизу: колонки «футболка | принты | файлы». */
function stripLayout(ctx: CanvasRenderingContext2D, blocks: InfoBlock[], w: number, qr: boolean) {
  const textW = w - 2 * GAP - 2 * 48 - (qr ? QR_COL + GAP : 0)
  const colW = [0.26, 0.5, 0.24].map((k) => k * textW)
  ctx.font = `400 ${LINE_SIZE}px ${FONT}`
  const wrapped = blocks.map((b, i) => b.lines.flatMap((l) => wrap(ctx, l, colW[i] - (b.swatch && l === b.lines[1] ? 64 : 0))))
  const h = Math.max(
    STRIP_MIN_H,
    48 * 2 + TITLE_SIZE + 24 + Math.max(...wrapped.map((l) => l.length)) * LINE_H,
    qr ? 48 * 2 + TITLE_SIZE + 24 + QR_SIDE : 0,
  )
  return { colW, wrapped, h }
}

function drawBlock(ctx: CanvasRenderingContext2D, b: InfoBlock, lines: string[], x: number, y: number) {
  ctx.fillStyle = C.muted
  ctx.font = `600 ${TITLE_SIZE}px ${FONT}`
  ctx.fillText(b.title.toUpperCase(), x, y)
  let yy = y + TITLE_SIZE + 24
  ctx.font = `400 ${LINE_SIZE}px ${FONT}`
  for (const l of lines) {
    let tx = x
    if (b.swatch && l === lines[lines.length - 1]) {
      // кружок цвета ткани перед строкой «Ткань …»
      ctx.beginPath()
      ctx.arc(x + 20, yy + LINE_SIZE / 2 + 2, 20, 0, Math.PI * 2)
      ctx.fillStyle = b.swatch
      ctx.fill()
      ctx.strokeStyle = C.border
      ctx.lineWidth = 3
      ctx.stroke()
      tx += 64
    }
    ctx.fillStyle = C.text
    ctx.fillText(l, tx, yy)
    yy += LINE_H
  }
}

/** QR-код ссылки: тёмные модули на белом с полем 4 модуля, вписан в квадрат side × side. */
function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, side: number) {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const n = qr.getModuleCount()
  const cell = Math.floor(side / (n + 8))
  const size = cell * (n + 8)
  const ox = x + Math.floor((side - size) / 2) + 4 * cell
  const oy = y + Math.floor((side - size) / 2) + 4 * cell
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(x, y, side, side)
  ctx.fillStyle = '#000000'
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell)
}

function drawQrBlock(ctx: CanvasRenderingContext2D, url: string, title: string, x: number, y: number) {
  ctx.fillStyle = C.muted
  ctx.font = `600 ${TITLE_SIZE}px ${FONT}`
  ctx.fillText(title.toUpperCase(), x, y)
  drawQr(ctx, url, x, y + TITLE_SIZE + 24, QR_SIDE)
}

/** Собрать лист мокапа в PNG. qrUrl — ссылка на дизайн в облаке (QR-код в блоке информации). */
export async function renderMockupSheet(design: Design, fabricColor: string, text: SheetText, qrUrl?: string | null): Promise<Blob | null> {
  if (!mockup.renderViews) return null
  const views = sheetViews(design)
  const sheet = document.createElement('canvas')
  sheet.width = SHEET_W
  sheet.height = SHEET_H
  const ctx = sheet.getContext('2d')!
  ctx.textBaseline = 'top'
  const blocks = infoBlocks(design, fabricColor, text)
  const strip = stripLayout(ctx, blocks, SHEET_W - 2 * PAD, !!qrUrl)
  const { cells, info, infoInCell } = layout(views.length, strip.h)

  ctx.fillStyle = C.sheet
  ctx.fillRect(0, 0, SHEET_W, SHEET_H)

  // Все виды одного размера (по наименьшей клетке), чтобы футболка везде была одного масштаба.
  const shotW = Math.round(Math.min(...cells.map((c) => c.w)))
  const shotH = Math.round(Math.min(...cells.map((c) => c.h)) - CAPTION_H)
  const shots = mockup.renderViews(views.map((v) => v.view), shotW, shotH)
  if (shots.length !== views.length) return null

  views.forEach((v, i) => {
    const c = cells[i]
    ctx.fillStyle = C.cell
    roundRect(ctx, c, 32)
    ctx.fill()
    ctx.drawImage(shots[i], c.x + (c.w - shotW) / 2, c.y + (c.h - CAPTION_H - shotH) / 2)
    ctx.fillStyle = C.text
    ctx.font = `500 ${LINE_SIZE}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.fillText(text.views[v.id], c.x + c.w / 2, c.y + c.h - CAPTION_H + 8)
    ctx.textAlign = 'left'
  })

  // Информационный блок
  ctx.strokeStyle = C.border
  ctx.lineWidth = 3
  roundRect(ctx, info, 32)
  ctx.stroke()
  if (infoInCell) {
    // В клетке — блоки друг под другом
    let y = info.y + 48
    const w = info.w - 96
    for (const b of blocks) {
      ctx.font = `400 ${LINE_SIZE}px ${FONT}`
      const lines = b.lines.flatMap((l) => wrap(ctx, l, w - (b.swatch && l === b.lines[1] ? 64 : 0)))
      drawBlock(ctx, b, lines, info.x + 48, y)
      y += TITLE_SIZE + 24 + lines.length * LINE_H + 32
    }
    if (qrUrl) drawQrBlock(ctx, qrUrl, text.qrTitle, info.x + info.w - 48 - QR_SIDE, info.y + info.h - 48 - QR_SIDE - TITLE_SIZE - 24)
  } else {
    let x = info.x + 48
    blocks.forEach((b, i) => {
      drawBlock(ctx, b, strip.wrapped[i], x, info.y + 48)
      x += strip.colW[i] + GAP
    })
    if (qrUrl) drawQrBlock(ctx, qrUrl, text.qrTitle, info.x + info.w - 48 - QR_COL, info.y + 48)
  }

  return new Promise((resolve) => sheet.toBlob(resolve, 'image/png'))
}

/** Для подписи принта: отступы и деталь (тексты собирает вызывающий). */
export function printFacts(design: Design, piece: PrintPieceId, i: number) {
  const it = design[piece][i]
  const o = printOffsets(pieceById(piece), it)
  return { item: it, ...o }
}

export function garmentFacts() {
  const g = activeGarment()
  return { kind: g.kind, size: g.size, fit: g.fit, product: g.product ?? 'tshirt' }
}
