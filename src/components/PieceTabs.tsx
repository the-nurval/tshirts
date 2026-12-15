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

export function PieceTabs({ value, onChange, counts, problems }: {
  value: PrintPieceId
  onChange: (id: PrintPieceId) => void
  counts: Record<PrintPieceId, number>
  problems: Record<PrintPieceId, boolean>
}) {
  const t = useT()
  const name = usePieceName()
  return (
    <div className="tabs" role="tablist" data-tour="pieces">
      {printablePieces().map((p) => (
        <button
          key={p.id}
          type="button"
          role="tab"
          aria-selected={p.id === value}
          className="tab"
          onClick={() => onChange(p.id)}
        >
          {name(p.id)}
          {counts[p.id] > 0 && (
            <span
              className={problems[p.id] ? 'tab-badge is-danger' : 'tab-badge'}
              title={problems[p.id] ? t.tabHasProblems : undefined}
            >
              {counts[p.id]}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
