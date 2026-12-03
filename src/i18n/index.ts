import { createContext, useContext } from 'react'
import { ru, type Dict } from './ru'

export const dictionaries: Record<string, Dict> = { ru }
export type Locale = keyof typeof dictionaries

export const LocaleContext = createContext<Locale>('ru')

/** Словарь текущего языка: const t = useT(); t.fabricColor */
export function useT(): Dict {
  return dictionaries[useContext(LocaleContext)] ?? ru
}
