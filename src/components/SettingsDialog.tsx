import { useContext, useEffect, useRef, useState } from 'react'
import { LocaleContext, SetLocaleContext, dictionaries, useT, type Locale } from '../i18n'
import { THEMES, loadPrefs, savePrefs, type Theme } from '../editor/prefs'
import { applyTheme } from '../theme'

/** Настройки: язык и тема. Запоминаются в этом браузере. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const locale = useContext(LocaleContext)
  const setLocale = useContext(SetLocaleContext)
  const [theme, setTheme] = useState<Theme>(loadPrefs().theme ?? 'light')
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  const pickTheme = (v: Theme) => {
    setTheme(v)
    applyTheme(v)
    savePrefs({ theme: v })
  }
  const themeName: Record<Theme, string> = { light: t.themeLight, gray: t.themeGray, dark: t.themeDark, contrast: t.themeContrast }
  return (
    <dialog ref={ref} className="dialog dialog-small" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body settings">
        <div className="dialog-head">
          <h2 className="card-title">{t.settings}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t.close}>
            <span aria-hidden="true" className="icon-text">×</span>
          </button>
        </div>
        <label className="field">
          <span className="field-label">{t.settingsLanguage}</span>
          <select className="select" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            {Object.entries(dictionaries).map(([id, d]) => (
              <option key={id} value={id}>
                {d.langName}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span className="field-label">{t.settingsTheme}</span>
          <div className="segmented settings-theme" role="group" aria-label={t.settingsTheme}>
            {THEMES.map((v) => (
              <button key={v} type="button" className="segment" aria-pressed={v === theme} onClick={() => pickTheme(v)}>
                {themeName[v]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  )
}
