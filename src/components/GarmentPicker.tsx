import { fmt, useT } from '../i18n'
import { garmentEntry, garmentIndex, type GarmentKind, type GarmentSize } from '../config/garment'

const KINDS: GarmentKind[] = ['men', 'women']

export function GarmentPicker({ currentId, loading, scaleFrom, onChange, onScale, onDismissScale }: {
  currentId: string
  loading: boolean
  /** С какой футболки перенесены принты (пока не нажали «Масштабировать») */
  scaleFrom: string | null
  onChange: (kind: GarmentKind, size: GarmentSize) => void
  onScale: () => void
  onDismissScale: () => void
}) {
  const t = useT()
  const cur = garmentEntry(currentId)
  const sizes = garmentIndex.filter((g) => g.kind === cur.kind)
  const kindName = (k: GarmentKind) => (k === 'men' ? t.kindMen : t.kindWomen)
  const fitName = (f: string) => (f === 'fitted' ? t.fitFitted : t.fitOversize)
  const from = scaleFrom ? garmentEntry(scaleFrom) : null
  const k = from ? cur.chestHalf / from.chestHalf : 1

  return (
    <section className="card">
      <h2 className="card-title">{t.garmentSection}</h2>
      <div className="chips" role="group" aria-label={t.garmentSection}>
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className="chip"
            aria-pressed={cur.kind === kind}
            disabled={loading}
            onClick={() => onChange(kind, cur.size)}
          >
            {kindName(kind)}
          </button>
        ))}
      </div>
      <div className="field">
        <span className="field-label">{t.sizeLabel}</span>
        <div className="chips chips-sizes" role="group" aria-label={t.sizeLabel}>
          {sizes.map((g) => (
            <button
              key={g.id}
              type="button"
              className="chip chip-size"
              aria-pressed={g.id === currentId}
              disabled={loading}
              onClick={() => onChange(g.kind, g.size)}
            >
              {g.size}
            </button>
          ))}
        </div>
        <span className="field-hint">
          {fmt(t.garmentInfo, { fit: fitName(cur.fit), chest: cur.chestHalf })}
        </span>
      </div>
      {from && (
        <div className="notice">
          <span>
            {fmt(t.scaleHint, { from: `${kindName(from.kind).toLowerCase()} ${from.size}`, to: `${kindName(cur.kind).toLowerCase()} ${cur.size}` })}
          </span>
          <div className="chips">
            <button type="button" className="button button-small button-primary" onClick={onScale}>
              {fmt(t.scaleButton, { k: k.toFixed(2).replace('.', ',') })}
            </button>
            <button type="button" className="button button-small" onClick={onDismissScale}>
              {t.scaleDismiss}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
