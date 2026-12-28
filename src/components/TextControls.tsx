import { useEffect, useId, useState } from 'react'
import { useT } from '../i18n'
import { FONTS, SPACING_LIMITS, fontById, loadFont, type TextAlign, type TextSpec } from '../editor/text'
import { FabricColorControl } from './FabricColorControl'
import { NumField } from './NumField'
import { Section } from './Section'

/** Настройки надписи двумя разделами: «Текст» (содержимое, цвет, выравнивание строк) и «Шрифт» (гарнитура, жирность, интервал). */
export function TextControls({ spec, onChange }: { spec: TextSpec; onChange: (patch: Partial<TextSpec>) => void }) {
  const t = useT()
  const id = useId()
  const [text, setText] = useState(spec.content)
  const [focused, setFocused] = useState(false)
  // Отмена/повтор меняют текст снаружи — показываем его, если поле сейчас не редактируют
  useEffect(() => {
    if (!focused) setText(spec.content)
  }, [spec.content, focused])

  // Названия шрифтов показываем их же начертанием — шрифты подгружаются, когда открыта надпись
  const [, setFontsReady] = useState(0)
  useEffect(() => {
    let alive = true
    for (const f of FONTS) loadFont(f.id, 400).then(() => alive && setFontsReady((n) => n + 1), () => {})
    return () => {
      alive = false
    }
  }, [])

  const font = fontById(spec.font)
  const multiline = spec.content.includes('\n')
  const aligns: { v: TextAlign; label: string }[] = [
    { v: 'left', label: t.textAlignLeft },
    { v: 'center', label: t.textAlignCenter },
    { v: 'right', label: t.textAlignRight },
  ]
  const setSpacing = (pct: number) =>
    onChange({ spacing: Math.min(SPACING_LIMITS.max, Math.max(SPACING_LIMITS.min, pct / 100)) })

  return (
    <>
      <Section id="text" title={t.textContent}>
        <div className="field">
          <textarea
            id={id}
            className="text-input text-area"
            aria-label={t.textContent}
            rows={2}
            maxLength={500}
            value={text}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              setText(e.target.value)
              if (e.target.value.trim()) onChange({ content: e.target.value })
            }}
          />
          <span className="field-hint only-wide">{t.textContentHint}</span>
        </div>
        <FabricColorControl label={t.textColor} value={spec.color} onChange={(color) => onChange({ color })} />
        <div className="text-style-row">
          <span className="field-label">{t.textAlign}</span>
          <div className="segmented" role="group" aria-label={t.textAlign}>
            {aligns.map((a) => (
              <button
                key={a.v}
                type="button"
                className="segment"
                aria-pressed={spec.align === a.v}
                aria-label={a.label}
                title={multiline ? a.label : t.textAlignHint}
                disabled={!multiline}
                onClick={() => onChange({ align: a.v })}
              >
                <AlignTextIcon a={a.v} />
              </button>
            ))}
          </div>
        </div>
      </Section>
      <Section id="font" title={t.textFont}>
        <div className="font-grid" role="group" aria-label={t.textFont}>
          {FONTS.map((f) => (
            <button
              key={f.id}
              type="button"
              className="font-button"
              aria-pressed={f.id === spec.font}
              style={{ fontFamily: `'tshirts-${f.id}', sans-serif` }}
              title={f.name}
              onClick={() => onChange({ font: f.id })}
            >
              {f.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="button text-bold"
          aria-pressed={spec.bold && font.bold}
          disabled={!font.bold}
          title={font.bold ? t.textBold : t.textNoBold}
          onClick={() => onChange({ bold: !spec.bold })}
        >
          {t.textBold}
        </button>
        <NumField
          id="text-spacing"
          label={t.textSpacing}
          unit="%"
          value={Math.round(spec.spacing * 100)}
          step={1}
          bigStep={10}
          onCommit={setSpacing}
          onStep={setSpacing}
        />
      </Section>
    </>
  )
}

function AlignTextIcon({ a }: { a: TextAlign }) {
  const lines = [16, 10, 14]
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
      {lines.map((len, i) => {
        const x0 = a === 'left' ? 2 : a === 'right' ? 18 - len : 10 - len / 2
        return <path key={i} d={`M${x0} ${5 + i * 5}h${len}`} />
      })}
    </svg>
  )
}
