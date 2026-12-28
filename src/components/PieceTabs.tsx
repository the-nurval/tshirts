import { useT } from '../i18n'
import { printablePieces, type PrintPieceId } from '../editor/design'

/** Название детали на текущем языке. */
export function usePieceName() {
  const t = useT()
  const names: Record<PrintPieceId, string> = {
    front: t.pieceFront,
    back: t.pieceBack,
    sleeve_left: t.pieceSleeveLeft,
    sleeve_right: t.pieceSleeveRight,
    hood_left: t.pieceHoodLeft,
    hood_right: t.pieceHoodRight,
  }
  return (id: PrintPieceId) => names[id]
}

/** Детали лекала выпадающим списком, как «Ракурс» на 3D. В пункте — число принтов и «!», если какой-то вышел за зону. */
export function PieceTabs({ value, onChange, counts, problems }: {
  value: PrintPieceId
  onChange: (id: PrintPieceId) => void
  counts: Record<PrintPieceId, number>
  problems: Record<PrintPieceId, boolean>
}) {
  const t = useT()
  const name = usePieceName()
  return (
    <div className="tabs">
      <select
        className="garment-select piece-select"
        data-tour="pieces"
        aria-label={t.pieceSelect}
        title={t.pieceSelect}
        value={value}
        onChange={(e) => onChange(e.target.value as PrintPieceId)}
      >
        {printablePieces().map((p) => (
          <option key={p.id} value={p.id}>
            {name(p.id)}
            {counts[p.id] > 0 ? ` · ${counts[p.id]}` : ''}
            {problems[p.id] ? ` · ${t.tabHasProblems}` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}
