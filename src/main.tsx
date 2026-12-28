import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { LocaleContext, SetLocaleContext, dictionaries, type Locale } from './i18n'
import { loadPrefs, savePrefs } from './editor/prefs'
import { applyTheme } from './theme'
// Шрифты как на nurval.ee: Roboto — текст, Outfit — заголовки (кириллицы в Outfit нет — там Roboto)
import '@fontsource/roboto/400.css'
import '@fontsource/roboto/500.css'
import '@fontsource/roboto/700.css'
import '@fontsource/outfit/600.css'
import '@fontsource/outfit/700.css'
import './styles.css'

const prefs = loadPrefs()
// Тему ставим до первой отрисовки — без вспышки светлой страницы
applyTheme(prefs.theme ?? 'system')

function Root() {
  const [locale, setLocale] = useState<Locale>(prefs.locale && prefs.locale in dictionaries ? prefs.locale : 'ru')
  const change = (l: Locale) => {
    setLocale(l)
    document.documentElement.lang = l
    savePrefs({ locale: l })
  }
  return (
    <LocaleContext.Provider value={locale}>
      <SetLocaleContext.Provider value={change}>
        <App />
      </SetLocaleContext.Provider>
    </LocaleContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
