import { activeGarment, garmentSlug } from '../config/garment'
import { loadPrefs, savePrefs } from './prefs'

/** Номер заказа или имя клиента — попадает в имена файлов, placement.txt и мокап-лист. Помнится, пока поле не очистят. */
let orderName = (loadPrefs().orderName ?? '').trim()
/** Как ввели (с пробелами) — для поля ввода после перезагрузки. */
export function savedOrderInput() {
  return loadPrefs().orderName ?? ''
}
export function setOrderName(v: string) {
  orderName = v.trim()
  savePrefs({ orderName: v })
}
export function getOrderName() {
  return orderName
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya',
}

/** Для имён файлов: латиница, цифры и дефисы (кириллицу и пробелы не любят RIP и почта). */
export function orderSlug() {
  return orderName
    .toLowerCase()
    .split('')
    .map((c) => TRANSLIT[c] ?? c)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/** Общая часть имён файлов: «заказ_вид-размер», например a123-ivanov_women-S. */
export function fileTag() {
  return [orderSlug(), garmentSlug(activeGarment())].filter(Boolean).join('_')
}
