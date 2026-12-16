import { printablePieces, type PrintPieceId } from './design'

/** Место детали на общем листе выкройки, мм. */
export interface PieceBox {
  id: PrintPieceId
  x: number
  y: number
  w: number
  h: number
}

/** Ряды листа: рукава сверху, перед и спинка, ниже — капюшон. Правый рукав слева, как на изделии лицом к нам. */
const ROWS: PrintPieceId[][] = [
  ['sleeve_right', 'sleeve_left'],
  ['front', 'back'],
  ['hood_left', 'hood_right'],
]
export const GAP_X_MM = 100
/** Между рядами — место под подпись детали. */
const GAP_Y_MM = 80
/** Под нижним рядом тоже подпись. */
export const LABEL_SPACE_MM = 40

/** Раскладка всех деталей текущего изделия на одном листе. */
export function patternLayout() {
  const pieces = new Map(printablePieces().map((p) => [p.id, p]))
  const rows = ROWS.map((r) => r.filter((id) => pieces.has(id))).filter((r) => r.length > 0)
  const rowW = rows.map((r) => r.reduce((s, id) => s + pieces.get(id)!.widthMm, 0) + GAP_X_MM * (r.length - 1))
  const width = Math.max(...rowW)
  const boxes = new Map<PrintPieceId, PieceBox>()
  let y = 0
  rows.forEach((r, i) => {
    const h = Math.max(...r.map((id) => pieces.get(id)!.heightMm))
    let x = (width - rowW[i]) / 2
    for (const id of r) {
      const p = pieces.get(id)!
      // детали ряда выровнены по низу: короткий рукав не висит над длинным
      boxes.set(id, { id, x, y: y + h - p.heightMm, w: p.widthMm, h: p.heightMm })
      x += p.widthMm + GAP_X_MM
    }
    y += h + GAP_Y_MM
  })
  return { boxes, width, height: y - GAP_Y_MM + LABEL_SPACE_MM }
}

/** Точка внутри многоугольника (контур детали). */
export function insidePolygon(x: number, y: number, poly: [number, number][]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
