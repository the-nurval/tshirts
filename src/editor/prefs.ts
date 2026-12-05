import { garmentIndex } from '../config/garment'

/** Что помним между заходами (только в этом браузере): футболка, размер и цвет ткани. Принты не сохраняются. */
export interface Prefs {
  garmentId?: string
  fabricColor?: string
}

const KEY = 'tshirt-prefs-v1'

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs
    return {
      garmentId: garmentIndex.some((g) => g.id === raw.garmentId) ? raw.garmentId : undefined,
      fabricColor: typeof raw.fabricColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.fabricColor) ? raw.fabricColor : undefined,
    }
  } catch {
    return {}
  }
}

export function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    // приватный режим или запрет хранилища — просто не запоминаем
  }
}
