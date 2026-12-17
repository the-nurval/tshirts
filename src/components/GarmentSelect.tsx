import { useT } from '../i18n'
import { availableKinds, availableProducts, garmentEntry, type GarmentKind, type GarmentProduct, type GarmentSize } from '../config/garment'
import { kindName, productName } from '../editor/garmentLabel'

/** Список изделий поверх 3D: сменить изделие, не возвращаясь на первый шаг. Размер остаётся прежним. */
export function GarmentSelect({ currentId, loading, onChange }: {
  currentId: string
  loading: boolean
  onChange: (product: GarmentProduct, kind: GarmentKind, size: GarmentSize) => void
}) {
  const t = useT()
  const cur = garmentEntry(currentId)
  const options = availableProducts().flatMap((p) => {
    const kinds = availableKinds(p)
    // у шоппера крой один — без «мужской/женский»
    if (p === 'bag' || kinds.length < 2) return [{ value: `${p}|${kinds[0]}`, label: productName(t, p) }]
    return kinds.map((k) => ({ value: `${p}|${k}`, label: `${productName(t, p)} ${kindName(t, k, p).toLowerCase()}` }))
  })
  const value = options.some((o) => o.value === `${cur.product}|${cur.kind}`) ? `${cur.product}|${cur.kind}` : `${cur.product}|${availableKinds(cur.product)[0]}`
  return (
    <select
      className="garment-select"
      aria-label={t.garmentSwitch}
      title={t.garmentSwitch}
      value={value}
      disabled={loading}
      onChange={(e) => {
        const [p, k] = e.target.value.split('|') as [GarmentProduct, GarmentKind]
        onChange(p, k, cur.size)
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
