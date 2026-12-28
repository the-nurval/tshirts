import { fmt, useT } from '../i18n'
import { activeGarment, availableKinds, availableProducts, garmentEntry, garmentIndex, type GarmentKind, type GarmentProduct, type GarmentSize } from '../config/garment'
import { garmentName, kindName as kindLabel, productName } from '../editor/garmentLabel'

export function GarmentPicker({ currentId, loading, scaleFrom, onChange, onScale, onDismissScale }: {
  currentId: string
  loading: boolean
  /** С какой футболки перенесены принты (пока не нажали «Масштабировать») */
  scaleFrom: string | null
  onChange: (product: GarmentProduct, kind: GarmentKind, size: GarmentSize) => void
  onScale: () => void
  onDismissScale: () => void
}) {
  const t = useT()
  const cur = garmentEntry(currentId)
  const sizes = garmentIndex.filter((g) => g.kind === cur.kind && g.product === cur.product)
  const products = availableProducts()
  const kinds = availableKinds(cur.product)
  const kindName = (k: GarmentKind, p: GarmentProduct = cur.product) => kindLabel(t, k, p)
  const fitName = (f: string) => (f === 'fitted' ? t.fitFitted : t.fitOversize)
  const from = scaleFrom ? garmentEntry(scaleFrom) : null
  const k = from ? cur.chestHalf / from.chestHalf : 1

  return (
    <section className="card" data-tour="garment">
      <h2 className="card-title">{t.garmentSection}</h2>
      {products.length > 1 && (
        <div className="field">
        {/* на компьютере над сеткой и так заголовок «Изделие» */}
        <span className="field-label only-narrow">{t.productLabel}</span>
        <div className="chips chips-products" role="group" aria-label={t.productLabel}>
          {products.map((p) => (
            <button
              key={p}
              type="button"
              className="chip"
              aria-pressed={cur.product === p}
              disabled={loading}
              onClick={() => onChange(p, cur.kind, cur.size)}
            >
              {productName(t, p)}
            </button>
          ))}
        </div>
        </div>
      )}
      {kinds.length > 0 && (
        <div className="field">
        <span className="field-label">{t.kindLabel}</span>
        <div className="segmented segmented-fill" role="group" aria-label={t.kindLabel}>
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              className="segment"
              aria-pressed={cur.kind === kind}
              disabled={loading}
              onClick={() => onChange(cur.product, kind, cur.size)}
            >
              {kindName(kind)}
            </button>
          ))}
        </div>
        </div>
      )}
      {/* у шоппера один размер — вместо размеров его габарит */}
      {cur.product === 'bag' ? (
        <span className="field-hint">
          {fmt(t.bagInfo, {
            w: Math.round(Number(activeGarment().measurements.widthMm)),
            h: Math.round(Number(activeGarment().measurements.heightMm)),
          })}
        </span>
      ) : (
      <div className="field">
        <span className="field-label">{t.sizeLabel}</span>
        <div className="segmented segmented-fill" role="group" aria-label={t.sizeLabel}>
          {sizes.map((g) => (
            <button
              key={g.id}
              type="button"
              className="segment"
              aria-pressed={g.id === currentId}
              disabled={loading}
              onClick={() => onChange(g.product, g.kind, g.size)}
            >
              {g.size}
            </button>
          ))}
        </div>
        <span className="field-hint">
          {fmt(t.garmentInfo, { fit: fitName(cur.fit), chest: cur.chestHalf })}
        </span>
      </div>
      )}
      {from && (
        <div className="notice">
          <span>
            {fmt(t.scaleHint, { from: `${garmentName(t, from.product, from.kind).toLowerCase()} ${from.size}`, to: `${garmentName(t, cur.product, cur.kind).toLowerCase()} ${cur.size}` })}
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
