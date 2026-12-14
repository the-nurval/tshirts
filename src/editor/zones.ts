import zonesJson from '../config/printZones.json'
import type { Dict } from '../i18n/ru'
import { activeGarment } from '../config/garment'
import { pieceById, pieceReference, rotatedHalfSize, type PrintItem, type PrintPieceId } from './design'

export interface PrintZone {
  id: string
  piece: PrintPieceId
  nameKey: keyof Dict
  widthMm: number
  heightMm: number
  offsetXMm: number
  topFromRefMm: number
  default?: boolean
}

const ZONES = zonesJson as unknown as Record<string, PrintZone[]>

/** Зоны текущего изделия: футболки — по ключу men / women, остальные — <изделие>_<крой>: sweatshirt_men, hoodie_zip_men. */
export function zones() {
  const g = activeGarment()
  const product = g.product ?? 'tshirt'
  if (product === 'bag') return ZONES.bag
  return ZONES[product === 'tshirt' ? g.kind : `${product}_${g.kind}`]
}

export function zonesForPiece(piece: PrintPieceId) {
  return zones().filter((z) => z.piece === piece)
}

export function zoneById(id: string | null) {
  return id ? (zones().find((z) => z.id === id) ?? null) : null
}

export function defaultZone(piece: PrintPieceId) {
  const list = zonesForPiece(piece)
  return list.find((z) => z.default) ?? list[0] ?? null
}

/** Прямоугольник зоны в мм детали. */
export function zoneRect(zone: PrintZone) {
  const ref = pieceReference(pieceById(zone.piece))
  const cx = ref.centreX + zone.offsetXMm
  return { x: cx - zone.widthMm / 2, y: ref.topY + zone.topFromRefMm, w: zone.widthMm, h: zone.heightMm, cx }
}

const TOLERANCE_MM = 0.5

/** На сколько мм принт (с учётом поворота) выходит за зону; 0 — помещается. */
export function zoneOverflowMm(item: PrintItem, zone: PrintZone) {
  const r = zoneRect(zone)
  const { halfW, halfH } = rotatedHalfSize(item)
  const over = Math.max(
    r.x - (item.cx - halfW),
    item.cx + halfW - (r.x + r.w),
    r.y - (item.cy - halfH),
    item.cy + halfH - (r.y + r.h),
    0,
  )
  return over > TOLERANCE_MM ? over : 0
}

export type ZoneStatus = { zone: PrintZone; overflowMm: number } | { zone: null; overflowMm: 0 }

export function zoneStatus(item: PrintItem): ZoneStatus {
  const zone = zoneById(item.zoneId)
  return zone ? { zone, overflowMm: zoneOverflowMm(item, zone) } : { zone: null, overflowMm: 0 }
}

export function isPrintOk(item: PrintItem) {
  const s = zoneStatus(item)
  return s.zone !== null && s.overflowMm === 0
}

function contains(zone: PrintZone, x: number, y: number) {
  const r = zoneRect(zone)
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
}

/**
 * К какой зоне относится принт после перемещения: остаётся в своей, пока его центр внутри неё;
 * если центр попал в другую зону — переходит в неё (в меньшую, если их несколько);
 * если ни в какую — остаётся в прежней (тогда видно, на сколько он из неё вышел).
 */
export function pickZone(piece: PrintPieceId, item: PrintItem): string | null {
  const current = zoneById(item.zoneId)
  if (current && current.piece === piece && contains(current, item.cx, item.cy)) return current.id
  const hit = zonesForPiece(piece)
    .filter((z) => contains(z, item.cx, item.cy))
    .sort((a, b) => a.widthMm * a.heightMm - b.widthMm * b.heightMm)
  return hit[0]?.id ?? (current && current.piece === piece ? current.id : null)
}

/** Поставить принт в зону: по центру зоны, верхним краем к верху зоны; уменьшить, если не влезает. */
export function placeInZone(item: Pick<PrintItem, 'widthMm' | 'heightMm' | 'angle'>, zone: PrintZone): Partial<PrintItem> {
  const r = zoneRect(zone)
  const probe = { ...item, cx: 0, cy: 0 } as PrintItem
  const { halfW, halfH } = rotatedHalfSize(probe)
  const k = Math.min(1, r.w / (2 * halfW), r.h / (2 * halfH))
  return {
    zoneId: zone.id,
    widthMm: item.widthMm * k,
    heightMm: item.heightMm * k,
    cx: r.cx,
    cy: r.y + halfH * k,
  }
}
