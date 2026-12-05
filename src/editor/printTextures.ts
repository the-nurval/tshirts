import * as THREE from 'three'
import { PRINT_PIECE_IDS, pieceById, type Design, type PrintItem, type PrintPieceId } from './design'
import { getImage } from './images'
import { cachedEffect, renderWithEffect } from './effects'
import { zoneOverflowMm, zoneRect, zonesForPiece } from './zones'

/** Плотность текстуры для 3D-превью (не для печати): пикселей на мм. */
const PREVIEW_PX_PER_MM = 2
const MAX_TEXTURE_SIDE = 2048

interface PieceTexture {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  pxPerMm: number
}

const pieces = new Map<PrintPieceId, PieceTexture>()

for (const id of PRINT_PIECE_IDS) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = false // UV из glTF: v растёт вниз, как у холста
  texture.anisotropy = 8
  pieces.set(id, { canvas, ctx, texture, pxPerMm: 1 })
}
fitTexturesToGarment()

/**
 * Подогнать холсты текстур под детали текущей футболки (после смены футболки или размера).
 * Размер текстуры в WebGL неизменяемый, поэтому при изменении она пересоздаётся (dispose).
 */
export function fitTexturesToGarment() {
  for (const [id, pt] of pieces) {
    const piece = pieceById(id)
    const pxPerMm = Math.min(PREVIEW_PX_PER_MM, MAX_TEXTURE_SIDE / Math.max(piece.widthMm, piece.heightMm))
    const w = Math.round(piece.widthMm * pxPerMm)
    const h = Math.round(piece.heightMm * pxPerMm)
    if (pt.canvas.width === w && pt.canvas.height === h && pt.pxPerMm === pxPerMm) continue
    pt.canvas.width = w
    pt.canvas.height = h
    pt.pxPerMm = pxPerMm
    pt.texture.dispose()
    pt.texture.needsUpdate = true
  }
}

/** Текстура принтов детали: прозрачный фон, UV (0,0) — левый верхний угол детали. */
export function printTexture(material: string): THREE.CanvasTexture | null {
  return pieces.get(material as PrintPieceId)?.texture ?? null
}

/**
 * Рисует принты на холсте в масштабе ppm (пикселей на мм); (originX, originY) — точка детали в мм,
 * которая попадёт в левый верхний угол холста. Используется и для превью, и для экспорта.
 */
export function drawPrints(
  ctx: CanvasRenderingContext2D,
  items: PrintItem[],
  ppm: number,
  originX = 0,
  originY = 0,
  /** для файла печати эффект считается заново и не кэшируется (он большой) */
  forExport = false,
) {
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.imageSmoothingQuality = 'high'
  for (const it of items) {
    const img = getImage(it.imageId)
    if (!img) continue
    ctx.setTransform(ppm, 0, 0, ppm, -originX * ppm, -originY * ppm)
    ctx.translate(it.cx, it.cy)
    ctx.rotate((it.angle * Math.PI) / 180)
    const src = !it.effect
      ? img.element
      : forExport
        ? renderWithEffect(img, it.widthMm, it.heightMm, it.effect, ppm)
        : cachedEffect(img, it.widthMm, it.heightMm, it.effect, ppm)
    ctx.drawImage(src, -it.widthMm / 2, -it.heightMm / 2, it.widthMm, it.heightMm)
    if (forExport && src instanceof HTMLCanvasElement) src.width = src.height = 0
  }
  ctx.restore()
}

const pending = new Set<PrintPieceId>()
let latest: Design | null = null
let frame = 0
/** Показывать зоны печати на 3D (пунктир прямо на ткани). */
let zonesOn = false

/** Пунктирные рамки зон поверх принтов; зона красная, если какой-то её принт вылез. */
function drawZones(ctx: CanvasRenderingContext2D, piece: PrintPieceId, items: PrintItem[], ppm: number) {
  ctx.save()
  ctx.setTransform(ppm, 0, 0, ppm, 0, 0)
  ctx.setLineDash([5, 4])
  for (const z of zonesForPiece(piece)) {
    const r = zoneRect(z)
    const bad = items.some((it) => it.zoneId === z.id && zoneOverflowMm(it, z) > 0)
    if (bad) {
      ctx.fillStyle = 'rgb(192 57 43 / 0.10)'
      ctx.fillRect(r.x, r.y, r.w, r.h)
    }
    // Светлая подложка под пунктиром — рамку видно и на белой, и на тёмной ткани
    ctx.lineWidth = 2.6
    ctx.strokeStyle = 'rgb(255 255 255 / 0.75)'
    ctx.strokeRect(r.x, r.y, r.w, r.h)
    ctx.lineWidth = 1.3
    ctx.strokeStyle = bad ? 'rgb(192 57 43)' : 'rgb(47 111 237)'
    ctx.strokeRect(r.x, r.y, r.w, r.h)
  }
  ctx.restore()
}

function redraw(id: PrintPieceId, design: Design, withZones: boolean) {
  const pt = pieces.get(id)!
  drawPrints(pt.ctx, design[id], pt.pxPerMm)
  if (withZones) drawZones(pt.ctx, id, design[id], pt.pxPerMm)
  pt.texture.needsUpdate = true
}

export function zonesOnTextures() {
  return zonesOn
}

/** Включить/выключить зоны на 3D — перерисовываем все детали. */
export function setZonesOnTextures(on: boolean) {
  zonesOn = on
  if (latest) updatePrintTextures(latest, null)
}

/** Сразу (без ожидания кадра) перерисовать все детали — с зонами или без (для снимков мокапа). */
export function redrawTexturesNow(withZones: boolean) {
  if (!latest) return
  for (const id of PRINT_PIECE_IDS) redraw(id, latest, withZones)
}

/** Перерисовать текстуры изменившихся деталей (не чаще одного раза за кадр). */
export function updatePrintTextures(design: Design, prev: Design | null) {
  for (const id of PRINT_PIECE_IDS) {
    if (!prev || prev[id] !== design[id]) pending.add(id)
  }
  latest = design
  if (frame || pending.size === 0) return
  frame = requestAnimationFrame(() => {
    frame = 0
    for (const id of pending) redraw(id, latest!, zonesOn)
    pending.clear()
  })
}
