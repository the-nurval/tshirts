import { useEffect, useId, useState } from 'react'
import { useT } from '../i18n'

/** Приводит ввод к #rrggbb; поддерживает «#abc», «abc», «aabbcc». Возвращает null, если формат неверный. */
export function normalizeHex(input: string): string | null {
  const s = input.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) return '#' + [...s].map((c) => c + c).join('')
  if (/^[0-9a-f]{6}$/.test(s)) return '#' + s
  return null
}

export function FabricColorControl({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label?: string }) {
  const t = useT()
  const id = useId()
  const [text, setText] = useState(value)
  const valid = normalizeHex(text) !== null

  useEffect(() => setText(value), [value])

  const commit = (raw: string) => {
    const hex = normalizeHex(raw)
    if (hex) onChange(hex)
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label ?? t.fabricColor}
      </label>
      <div className="color-row">
        <input
          className="color-swatch"
          type="color"
          value={value}
          aria-label={label ?? t.fabricColor}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          id={id}
          className={'text-input' + (valid ? '' : ' is-invalid')}
          type="text"
          inputMode="text"
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          aria-label={t.fabricColorHex}
          aria-invalid={!valid}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            commit(e.target.value)
          }}
          onBlur={() => setText(normalizeHex(text) ?? value)}
        />
      </div>
      {!valid && <div className="field-error">{t.fabricColorInvalid}</div>}
    </div>
  )
}
