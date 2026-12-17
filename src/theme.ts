import type { Theme } from './editor/prefs'

/** Тема на всей странице: атрибут data-theme у <html>; «как в системе» — без атрибута (решает prefers-color-scheme). */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
  window.dispatchEvent(new Event('themechange'))
}
