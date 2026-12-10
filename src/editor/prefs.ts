import { garmentIndex } from '../config/garment'

export type Step = 'garment' | 'print' | 'order'
export const STEPS: Step[] = ['garment', 'print', 'order']

/** Что помним между заходами (только в этом браузере): футболка, размер, цвет ткани, заказ и шаг. Принты не сохраняются. */
export interface Prefs {
  garmentId?: string
  fabricColor?: string
  orderName?: string
  step?: Step
}

const KEY = 'tshirt-prefs-v1'

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs
    return {
      garmentId: garmentIndex.some((g) => g.id === raw.garmentId) ? raw.garmentId : undefined,
      fabricColor: typeof raw.fabricColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.fabricColor) ? raw.fabricColor : undefined,
      orderName: typeof raw.orderName === 'string' ? raw.orderName.slice(0, 60) : undefined,
      step: STEPS.includes(raw.step as Step) ? raw.step : undefined,
    }
  } catch {
    return {}
  }
}

/** Дописывает переданные поля к сохранённым (остальные не трогает). */
export function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...p }))
  } catch {
    // приватный режим или запрет хранилища — просто не запоминаем
  }
}
