import { useEffect, useRef, useState } from 'react'
import { fmt, useT } from '../i18n'
import type { PrintItem } from '../editor/design'
import { formatNum } from './NumField'
import { Section } from './Section'
import { InfoIcon } from './InfoIcon'
import { getImage } from '../editor/images'
import {
  EFFECT_DEFAULTS,
  EFFECT_LIMITS,
  HALFTONE_PRESETS,
  renderWithEffect,
  type EffectMode,
  type PrintEffect,
} from '../editor/effects'
import type { Dict } from '../i18n/ru'

const MODES: { id: EffectMode | null; key: keyof Dict }[] = [
  { id: null, key: 'effectNone' },
  { id: 'halftone', key: 'effectHalftone' },
  { id: 'halftoneSoft', key: 'effectHalftoneSoft' },
  { id: 'grunge', key: 'effectGrunge' },
]
const MODE_HINT: Record<EffectMode, keyof Dict> = {
  halftone: 'effectHalftoneHint',
  halftoneSoft: 'effectHalftoneSoftHint',
  grunge: 'effectGrungeHint',
}
const PRESET_LABEL: Record<(typeof HALFTONE_PRESETS)[number]['id'], keyof Dict> = {
  soft: 'presetSoft',
  medium: 'presetMedium',
  fine: 'presetFine',
}

export function EffectControls({ item, fabricColor, onChange }: {
  item: PrintItem
  fabricColor: string
  onChange: (effect: PrintEffect | null) => void
}) {
  const t = useT()
  const e = item.effect
  const set = (patch: Partial<PrintEffect>) => e && onChange({ ...e, ...patch })
  const [info, setInfo] = useState(false)

  return (
    <Section
      id="effect"
      title={t.effectSection}
      aside={
        e && (
          <button
            type="button"
            className="icon-button info-button"
            aria-expanded={info}
            aria-label={t.effectInfo}
            title={t.effectInfo}
            onClick={() => setInfo((v) => !v)}
          >
            <InfoIcon />
          </button>
        )
      }
    >
      <div className="field">
      <div className="chips">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            className="chip"
            aria-pressed={(e?.mode ?? null) === m.id}
            onClick={() =>
              onChange(m.id ? { ...EFFECT_DEFAULTS[m.id], seed: e?.seed ?? Math.floor(Math.random() * 1e6) } : null)
            }
          >
            {t[m.key]}
          </button>
        ))}
      </div>
      {e && (
        <>
          {info && <span className="field-hint keep-hint">{t[MODE_HINT[e.mode]]}</span>}
          {e.mode !== 'grunge' ? (
            <>
              <div className="chips">
                {HALFTONE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="chip"
                    aria-pressed={e.lpi === p.lpi && (e.mode !== 'halftone' || Math.abs(e.amount - p.amount) < 0.005)}
                    onClick={() => set(e.mode === 'halftone' ? { lpi: p.lpi, amount: p.amount } : { lpi: p.lpi })}
                  >
                    {t[PRESET_LABEL[p.id]]} · {p.lpi}
                  </button>
                ))}
              </div>
              <Slider label={t.effectLpi} value={e.lpi} {...EFFECT_LIMITS.lpi} format={(v) => `${v} ${t.effectLpiUnit}`} onChange={(lpi) => set({ lpi })} />
              <Slider label={t.effectAngle} value={e.angle} {...EFFECT_LIMITS.angle} format={(v) => `${v}°`} onChange={(angle) => set({ angle })} />
              <Slider
                label={e.mode === 'halftone' ? t.effectDensity : t.effectStrength}
                value={e.amount}
                {...EFFECT_LIMITS.amount}
                format={(v) => `${Math.round(v * 100)} %`}
                onChange={(amount) => set({ amount })}
              />
            </>
          ) : (
            <>
              <Slider label={t.effectKnockout} value={e.amount} {...EFFECT_LIMITS.amount} format={(v) => `${Math.round(v * 100)} %`} onChange={(amount) => set({ amount })} />
              <Slider label={t.effectGrain} value={e.grainMm} {...EFFECT_LIMITS.grainMm} format={(v) => `${formatNum(v, t.decimalSep)} ${t.mm}`} onChange={(grainMm) => set({ grainMm })} />
              <button type="button" className="button button-small" onClick={() => set({ seed: Math.floor(Math.random() * 1e6) })}>
                {t.effectNewPattern}
              </button>
            </>
          )}
          <Loupe item={item} effect={e} fabricColor={fabricColor} />
        </>
      )}
      </div>
    </Section>
  )
}

function Slider({ label, value, min, max, step, format, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{label}</span>
        <span className="muted-inline">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(ev) => onChange(Number(ev.target.value))} />
    </label>
  )
}

const LOUPE_CSS_PX = 160
const LOUPE_MM = 20

/** Участок принта в настоящем разрешении печати — на выкройке и в 3D точки слишком мелкие, чтобы их разглядеть. */
function Loupe({ item, effect, fabricColor }: { item: PrintItem; effect: PrintEffect; fabricColor: string }) {
  const t = useT()
  const ref = useRef<HTMLCanvasElement>(null)
  const regionMm = Math.min(LOUPE_MM, item.widthMm, item.heightMm)
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const canvas = ref.current
      const img = getImage(item.imageId)
      if (!canvas || !img) return
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      const side = Math.round(LOUPE_CSS_PX * dpr)
      canvas.width = canvas.height = side
      const ppm = side / regionMm
      const region = { x: (item.widthMm - regionMm) / 2, y: (item.heightMm - regionMm) / 2, w: regionMm, h: regionMm }
      const part = renderWithEffect(img, item.widthMm, item.heightMm, effect, ppm, region, item.crop)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = fabricColor
      ctx.fillRect(0, 0, side, side)
      if (item.flipX) {
        ctx.translate(side, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(part, 0, 0, side, side)
    })
    return () => cancelAnimationFrame(id)
  }, [item.imageId, item.widthMm, item.heightMm, item.flipX, item.crop, effect, fabricColor, regionMm])
  return (
    <figure className="loupe">
      <canvas ref={ref} className="loupe-canvas" />
      <figcaption className="field-hint only-wide">{fmt(t.loupe, { mm: Math.round(regionMm) })}</figcaption>
    </figure>
  )
}
