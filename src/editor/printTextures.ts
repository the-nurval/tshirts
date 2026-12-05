import * as THREE from 'three'
import { PRINT_PIECE_IDS, pieceById, type Design, type PrintItem, type PrintPieceId } from './design'
import { getImage } from './images'
import { cachedEffect, renderWithEffect } from './effects'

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

/** Перерисовать текстуры изменившихся деталей (не чаще одного раза за кадр). */
export function updatePrintTextures(design: Design, prev: Design | null) {
  for (const id of PRINT_PIECE_IDS) {
    if (!prev || prev[id] !== design[id]) pending.add(id)
  }
  latest = design
  if (frame || pending.size === 0) return
  frame = requestAnimationFrame(() => {
    frame = 0
    for (const id of pending) {
      const pt = pieces.get(id)!
      drawPrints(pt.ctx, latest![id], pt.pxPerMm)
      pt.texture.needsUpdate = true
    }
    pending.clear()
  })
}
