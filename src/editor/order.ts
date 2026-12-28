import { activeGarment, garmentSlug } from '../config/garment'
import { loadPrefs, savePrefs } from './prefs'

/** Номер заказа и клиент — вместе попадают в имена файлов, placement.txt и мокап-лист. Помнятся, пока поля не очистят. */
const joinOrder = (number: string, client: string) => [number.trim(), client.trim()].filter(Boolean).join(' ')
let orderName = joinOrder(loadPrefs().orderName ?? '', loadPrefs().orderClient ?? '')
/** Как ввели — для полей после перезагрузки. */
export function savedOrderInput() {
  const p = loadPrefs()
  return { number: p.orderName ?? '', client: p.orderClient ?? '' }
}
export function setOrder(number: string, client: string) {
  orderName = joinOrder(number, client)
  savePrefs({ orderName: number, orderClient: client })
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
