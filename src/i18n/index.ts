import { createContext, useContext } from 'react'

import { en } from './en'
import { et } from './et'
import { ru, type Dict } from './ru'

export const dictionaries: Record<string, Dict> = { ru, en, et }
export type Locale = keyof typeof dictionaries

export const LocaleContext = createContext<Locale>('ru')
/** Сменить язык (настройки). */
export const SetLocaleContext = createContext<(l: Locale) => void>(() => {})

/** Словарь текущего языка: const t = useT(); t.fabricColor */
export function useT(): Dict {
  return dictionaries[useContext(LocaleContext)] ?? ru
}

/** Подстановка значений в строку: fmt('Деталь «{piece}»', { piece: 'Перед' }) */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`))
}
