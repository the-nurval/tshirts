import { activeGarment, type GarmentConfig, type GarmentPiece, type PieceId } from '../config/garment'
import type { PrintEffect } from './effects'
import type { TextSpec } from './text'

/** Принт на детали. Все размеры — в мм в системе координат детали (от левого верхнего угла габарита, y вниз). */
export interface PrintItem {
  id: string
  imageId: string
  /** Центр принта. */
  cx: number
  cy: number
  /** Размер без учёта поворота. */
  widthMm: number
  heightMm: number
  /** Поворот по часовой стрелке, градусы. */
  angle: number
  /** Картинка отражена слева направо (зеркально). */
  flipX?: boolean
  /** Скрыт в слоях: не виден и не идёт в печать. */
  hidden?: boolean
  /** Обрезка: видимая часть картинки в долях её размера (0…1). Нет — картинка целиком. */
  crop?: Crop
  /** Надпись: картинка принта собрана из этого текста (меняется вместе с ним). */
  text?: TextSpec
  /** Зона печати, к которой привязан принт (null — вне зон). */
  zoneId: string | null
  /** Растр или потёртость (null — сплошная заливка). */
  effect: PrintEffect | null
}

export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

export type PrintPieceId = Extract<PieceId, 'front' | 'back' | 'sleeve_left' | 'sleeve_right' | 'hood_left' | 'hood_right'>
export type Design = Record<PrintPieceId, PrintItem[]>

/** Все детали, на которых бывает печать. У изделия может быть не каждая (капюшон — только у толстовок). */
export const PRINT_PIECE_IDS: PrintPieceId[] = ['front', 'back', 'sleeve_left', 'sleeve_right', 'hood_left', 'hood_right']

/** Детали для печати текущей футболки. */
export function printablePieces() {
  return activeGarment().pieces.filter((p) => p.printable) as (GarmentPiece & { id: PrintPieceId })[]
}

export function pieceById(id: PrintPieceId) {
  return printablePieces().find((p) => p.id === id)!
}

/** Есть ли деталь у изделия (по умолчанию — у текущего). */
export function hasPiece(id: PrintPieceId, g: GarmentConfig = activeGarment()) {
  return g.pieces.some((p) => p.id === id && p.printable)
}

export const emptyDesign: Design = { front: [], back: [], sleeve_left: [], sleeve_right: [], hood_left: [], hood_right: [] }

export type DesignAction =
  | { type: 'add'; piece: PrintPieceId; item: PrintItem }
  | { type: 'update'; piece: PrintPieceId; id: string; patch: Partial<PrintItem> }
  | { type: 'remove'; piece: PrintPieceId; id: string }
  | { type: 'replace'; design: Design }
  /** Сдвиг принта в стопке слоёв: +1 — выше (ближе к зрителю), −1 — ниже. */
  | { type: 'move'; piece: PrintPieceId; id: string; by: 1 | -1 }
  /** Принт перетащили на другую деталь: снимаем с одной, кладём поверх на другую. */
  | { type: 'transfer'; from: PrintPieceId; to: PrintPieceId; id: string; patch: Partial<PrintItem> }

export function designReducer(state: Design, action: DesignAction): Design {
  if (action.type === 'replace') return action.design
  if (action.type === 'transfer') {
    const it = state[action.from].find((i) => i.id === action.id)
    if (!it || action.from === action.to) return state
    return {
      ...state,
      [action.from]: state[action.from].filter((i) => i.id !== action.id),
      [action.to]: [...state[action.to], { ...it, ...action.patch }],
    }
  }
  const list = state[action.piece]
  switch (action.type) {
    case 'add':
      return { ...state, [action.piece]: [...list, action.item] }
    case 'update':
      return { ...state, [action.piece]: list.map((it) => (it.id === action.id ? { ...it, ...action.patch } : it)) }
    case 'remove':
      return { ...state, [action.piece]: list.filter((it) => it.id !== action.id) }
    case 'move': {
      const i = list.findIndex((it) => it.id === action.id)
      const j = i + action.by
      if (i < 0 || j < 0 || j >= list.length) return state
      const next = [...list]
      ;[next[i], next[j]] = [next[j], next[i]]
      return { ...state, [action.piece]: next }
    }
  }
}

const NONE: PrintItem[] = []

/**
 * Принты только с деталей текущего изделия. Принты с деталей, которых у изделия нет (капюшон на футболке),
 * лежат в дизайне спрятанными и вернутся, когда снова выберут изделие с такой деталью.
 */
export function garmentDesign(design: Design): Design {
  const out = {} as Design
  for (const id of PRINT_PIECE_IDS) out[id] = hasPiece(id) ? design[id] : NONE
  return out
}

/** Сколько принтов спрятано из-за смены изделия и с каких деталей. */
export function parkedPrints(design: Design) {
  const pieces = PRINT_PIECE_IDS.filter((id) => !hasPiece(id) && design[id].length > 0)
  return { count: pieces.reduce((n, id) => n + design[id].length, 0), pieces }
}

/** Дизайн без скрытых принтов — то, что идёт в печать, мокап и ссылку. */
export function visibleDesign(design: Design): Design {
  const out = {} as Design
  for (const id of PRINT_PIECE_IDS) out[id] = design[id].filter((it) => !it.hidden)
  return out
}

export function hiddenCount(design: Design) {
  return PRINT_PIECE_IDS.reduce((n, id) => n + design[id].filter((it) => it.hidden).length, 0)
}

/** Опорные точки детали: центральная линия (x) и верхняя опорная точка (y) — горловина, верх рукава или верх детали (капюшон). */
export function pieceReference(piece: GarmentPiece): { centreX: number; topY: number; kind: 'neck' | 'sleeveTop' | 'pieceTop' } {
  const neck = piece.landmarks.neckCenter
  if (neck) return { centreX: neck[0], topY: neck[1], kind: 'neck' }
  const top = piece.landmarks.pieceTop
  if (top) return { centreX: top[0], topY: top[1], kind: 'pieceTop' }
  const cap = piece.landmarks.capTop
  return { centreX: cap[0], topY: cap[1], kind: 'sleeveTop' }
}

/** Габарит принта с учётом поворота. */
export function rotatedHalfSize(item: PrintItem) {
  const a = (item.angle * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  return {
    halfW: (item.widthMm / 2) * c + (item.heightMm / 2) * s,
    halfH: (item.widthMm / 2) * s + (item.heightMm / 2) * c,
  }
}

/** Отступы для показа: от горловины (верх рукава) до верхнего края принта и от центральной линии до центра принта. */
export function printOffsets(piece: GarmentPiece, item: PrintItem) {
  const ref = pieceReference(piece)
  const { halfH } = rotatedHalfSize(item)
  return {
    kind: ref.kind,
    fromTopMm: item.cy - halfH - ref.topY,
    fromCentreMm: item.cx - ref.centreX,
  }
}

let counter = 0
export function newId(prefix: string) {
  counter += 1
  return `${prefix}${Date.now().toString(36)}${counter}`
}
