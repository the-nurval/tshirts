import * as THREE from 'three'
import { PRINT_PIECE_IDS, hasPiece, pieceById, type Design, type PrintItem, type PrintPieceId } from './design'
import { drawCropped, getImage } from './images'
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
    if (!hasPiece(id)) continue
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
    if (!img || it.hidden) continue
    ctx.setTransform(ppm, 0, 0, ppm, -originX * ppm, -originY * ppm)
    ctx.translate(it.cx, it.cy)
    ctx.rotate((it.angle * Math.PI) / 180)
    if (it.flipX) ctx.scale(-1, 1)
    if (!it.effect) {
      drawCropped(ctx, img, it.crop, -it.widthMm / 2, -it.heightMm / 2, it.widthMm, it.heightMm)
      continue
    }
    const src = forExport
      ? renderWithEffect(img, it.widthMm, it.heightMm, it.effect, ppm, undefined, it.crop)
      : cachedEffect(img, it.widthMm, it.heightMm, it.effect, ppm, it.crop)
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
/** Принт под курсором мыши на 3D — обводится рамкой. */
let hover: { piece: PrintPieceId; id: string } | null = null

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

/** Сплошная рамка по краям принта (с поворотом) — подсветка при наведении. */
function drawHover(ctx: CanvasRenderingContext2D, it: PrintItem, ppm: number) {
  ctx.save()
  ctx.setTransform(ppm, 0, 0, ppm, 0, 0)
  ctx.translate(it.cx, it.cy)
  ctx.rotate((it.angle * Math.PI) / 180)
  const pad = 1.5
  const [x, y, w, h] = [-it.widthMm / 2 - pad, -it.heightMm / 2 - pad, it.widthMm + pad * 2, it.heightMm + pad * 2]
  ctx.lineWidth = 3.2
  ctx.strokeStyle = 'rgb(255 255 255 / 0.85)'
  ctx.strokeRect(x, y, w, h)
  ctx.lineWidth = 1.6
  ctx.strokeStyle = 'rgb(47 111 237)'
  ctx.strokeRect(x, y, w, h)
  ctx.restore()
}

function redraw(id: PrintPieceId, design: Design, overlays: boolean) {
  const pt = pieces.get(id)!
  drawPrints(pt.ctx, design[id], pt.pxPerMm)
  if (overlays && zonesOn) drawZones(pt.ctx, id, design[id], pt.pxPerMm)
  const h = overlays && hover?.piece === id ? design[id].find((it) => it.id === hover!.id) : undefined
  if (h) drawHover(pt.ctx, h, pt.pxPerMm)
  pt.texture.needsUpdate = true
}

/** Подсветить принт под курсором (null — убрать подсветку). */
export function setHoverOnTextures(h: { piece: PrintPieceId; id: string } | null) {
  if (hover?.piece === h?.piece && hover?.id === h?.id) return
  const prev = hover
  hover = h
  if (!latest) return
  for (const id of new Set([prev?.piece, h?.piece])) if (id) pending.add(id)
  updatePrintTextures(latest, latest)
}

/** Включить/выключить зоны на 3D — перерисовываем все детали. */
export function setZonesOnTextures(on: boolean) {
  zonesOn = on
  if (latest) updatePrintTextures(latest, null)
}

/** Сразу (без ожидания кадра) перерисовать все детали — с зонами и подсветкой или без них (для снимков мокапа). */
export function redrawTexturesNow(overlays: boolean) {
  if (!latest) return
  for (const id of PRINT_PIECE_IDS) redraw(id, latest, overlays)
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
    for (const id of pending) redraw(id, latest!, true)
    pending.clear()
  })
}
