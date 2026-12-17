import type { GarmentConfig } from '../config/garment'
import { PRINT_PIECE_IDS, hasPiece, pieceReference, rotatedHalfSize, type Design, type PrintPieceId } from './design'

function ref(g: GarmentConfig, id: PrintPieceId) {
  return pieceReference(g.pieces.find((p) => p.id === id)!)
}

/**
 * Перенос принтов на другое изделие: размер в мм и отступы от горловины (верха рукава) и от центра
 * сохраняются — так печатают одним файлом на все размеры.
 * Детали нет на новом изделии (капюшон на футболке) — её принты прячутся: хранятся отступами от опорной
 * точки и встают на место, когда снова выберут изделие с этой деталью.
 */
export function moveDesignToGarment(design: Design, from: GarmentConfig, to: GarmentConfig): Design {
  const out = { ...design }
  for (const id of PRINT_PIECE_IDS) {
    const onFrom = hasPiece(id, from)
    const onTo = hasPiece(id, to)
    if (!onFrom && !onTo) continue
    const a = onFrom ? ref(from, id) : { centreX: 0, topY: 0 }
    const b = onTo ? ref(to, id) : { centreX: 0, topY: 0 }
    const dx = b.centreX - a.centreX
    const dy = b.topY - a.topY
    out[id] = design[id].map((it) => ({ ...it, cx: it.cx + dx, cy: it.cy + dy }))
  }
  return out
}

/**
 * Масштабирование принтов под размер: размер принта и его смещение от центра умножаются на k
 * (k — отношение ширины по груди; для рукавов — ширины рукава). Верхний край остаётся на том же
 * расстоянии от горловины: зоны одинаковые в мм, и принт не должен уезжать из своей зоны.
 */
export function scaleDesign(design: Design, g: GarmentConfig, kTorso: number, kSleeve: number): Design {
  const out = { ...design }
  for (const id of PRINT_PIECE_IDS) {
    if (!hasPiece(id, g)) continue
    const r = ref(g, id)
    const k = id.startsWith('sleeve') ? kSleeve : kTorso
    out[id] = design[id].map((it) => {
      const next = { ...it, widthMm: it.widthMm * k, heightMm: it.heightMm * k }
      const top = it.cy - rotatedHalfSize(it).halfH
      return { ...next, cx: r.centreX + (it.cx - r.centreX) * k, cy: top + rotatedHalfSize(next).halfH }
    })
  }
  return out
}
