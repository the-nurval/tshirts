import { useEffect, useState, type KeyboardEvent } from 'react'

import { useT } from '../i18n'

/** Число для показа: целое, если дробная часть мала, иначе с одним знаком; разделитель — как принято в языке. */
export function formatNum(v: number, sep = ',') {
  const r = Math.round(v * 10) / 10
  return (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace('.', sep).replace('-', '−')
}

function parseNum(s: string): number | null {
  const v = Number(s.trim().replace(/\s/g, '').replace(',', '.').replace('−', '-'))
  return Number.isFinite(v) ? v : null
}

/**
 * Поле для числа: применяем по Enter и при уходе из поля, Esc — вернуть как было.
 * Стрелки вверх/вниз меняют на step, с Shift — на bigStep (применяется сразу).
 */
export function NumField({ id, label, value, unit, step = 1, bigStep = 10, onCommit, onStep }: {
  id: string
  label: string
  value: number
  unit: string
  step?: number
  bigStep?: number
  onCommit: (v: number) => void
  /** Шаг стрелками — серия шагов склеивается в один шаг отмены */
  onStep?: (v: number) => void
}) {
  const t = useT()
  const formatNum = (v: number) => formatNumber(v, t.decimalSep)
  const [text, setText] = useState(formatNum(value))
  /** Пользователь что-то ввёл и ещё не применил — пока не перезаписываем текст значением снаружи */
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing) setText(formatNum(value))
  }, [value, editing])

  const commit = () => {
    if (!editing) return
    setEditing(false)
    const v = parseNum(text)
    if (v !== null && formatNum(v) !== formatNum(value)) onCommit(v)
    else setText(formatNum(value))
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commit()
      e.currentTarget.select()
    } else if (e.key === 'Escape') {
      setEditing(false)
      setText(formatNum(value))
      e.currentTarget.blur()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const base = parseNum(text) ?? value
      const v = base + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? bigStep : step)
      setEditing(false)
      setText(formatNum(v))
      ;(onStep ?? onCommit)(v)
    }
  }

  return (
    <label className="num-field" htmlFor={id}>
      <span className="num-label">{label}</span>
      <span className="num-box">
        <input
          id={id}
          className="num-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onChange={(e) => {
            setEditing(true)
            setText(e.target.value)
          }}
          onKeyDown={onKey}
        />
        <span className="num-unit">{unit}</span>
      </span>
    </label>
  )
}

const formatNumber = formatNum
