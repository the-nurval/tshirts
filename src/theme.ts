import type { Theme } from './editor/prefs'

/** Тема на всей странице: атрибут data-theme у <html>. Системная тема не учитывается — только выбор в настройках. */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  window.dispatchEvent(new Event('themechange'))
}
