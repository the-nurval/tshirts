/**
 * Дизайн по ссылке (QR-код на мокапе): дизайн сохраняется в облако, ссылка открывает его на сайте.
 * В облаке у каждого дизайна папка <id>/: design.json (изделие, цвет ткани, принты) и исходные файлы картинок.
 * Сохранённое не меняется: правки после открытия по ссылке сохраняются новым мокапом с новым QR-кодом.
 * Номер заказа в облако не отправляем: по ссылке его видел бы любой.
 */
import { CLOUD, cloudEnabled } from '../config/cloud'
import { PRINT_PIECE_IDS, type Design, type PrintItem } from './design'
import { EFFECT_DEFAULTS, type PrintEffect } from './effects'
import { getImage, loadPrintImage } from './images'

const FORMAT = 'tshirts-design'
const VERSION = 1
/** Параметр адреса с номером дизайна: …/tshirts/?d=<id> */
export const SHARE_PARAM = 'd'
const ID_RE = /^[A-Za-z0-9]{10,32}$/
const IMAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

interface SharedFile {
  format: typeof FORMAT
  version: number
  garmentId: string
  fabricColor: string
  design: Design
  images: Record<string, { name: string; kind: 'png' | 'svg'; file: string }>
}

export interface SharedDesign {
  garmentId: string
  fabricColor: string
  design: Design
}

export class ShareError extends Error {}

/** Случайный номер: 12 знаков из 62 — подобрать чужую ссылку перебором нереально. */
function randomId(len = 12) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => abc[b % abc.length]).join('')
}

export function shareUrl(id: string) {
  const u = new URL(window.location.href)
  u.search = ''
  u.hash = ''
  u.searchParams.set(SHARE_PARAM, id)
  return u.toString()
}

/** Номер дизайна из адреса страницы (если открыли по QR-коду). */
export function sharedIdFromUrl(): string | null {
  const id = new URLSearchParams(window.location.search).get(SHARE_PARAM)
  return id && ID_RE.test(id) ? id : null
}

/** Убрать номер дизайна из адреса, чтобы перезагрузка не открывала его поверх правок. */
export function clearSharedIdFromUrl() {
  const u = new URL(window.location.href)
  u.searchParams.delete(SHARE_PARAM)
  window.history.replaceState(null, '', u.toString())
}

const objectUrl = (path: string) => `${CLOUD.url}/storage/v1/object/${CLOUD.bucket}/${path}`
const publicUrl = (path: string) => `${CLOUD.url}/storage/v1/object/public/${CLOUD.bucket}/${path}`

async function upload(path: string, body: Blob, type: string) {
  const res = await fetch(objectUrl(path), {
    method: 'POST',
    headers: { apikey: CLOUD.anonKey, Authorization: `Bearer ${CLOUD.anonKey}`, 'Content-Type': type, 'x-upsert': 'false' },
    body,
  })
  if (!res.ok) throw new ShareError(`upload ${res.status}`)
}

/** Последнее сохранённое: тот же дизайн второй раз не отправляем (мокап и ZIP подряд — один QR). */
let last: { design: Design; garmentId: string; fabricColor: string; url: string } | null = null

/** Сохранить дизайн в облако и вернуть ссылку на него. */
export async function shareDesign(design: Design, garmentId: string, fabricColor: string): Promise<string> {
  if (!cloudEnabled()) throw new ShareError('cloud not configured')
  if (last && last.design === design && last.garmentId === garmentId && last.fabricColor === fabricColor) return last.url
  const id = randomId()
  const used = new Set(PRINT_PIECE_IDS.flatMap((p) => design[p].map((it) => it.imageId)))
  const images: SharedFile['images'] = {}
  for (const imageId of used) {
    const img = getImage(imageId)
    if (!img) continue
    const file = `${imageId}.${img.kind}`
    await upload(`${id}/${file}`, img.file, img.kind === 'svg' ? 'image/svg+xml' : 'image/png')
    images[imageId] = { name: img.name, kind: img.kind, file }
  }
  const data: SharedFile = { format: FORMAT, version: VERSION, garmentId, fabricColor, design, images }
  await upload(`${id}/design.json`, new Blob([JSON.stringify(data)], { type: 'application/json' }), 'application/json')
  const url = shareUrl(id)
  last = { design, garmentId, fabricColor, url }
  return url
}

/** Открыть сохранённый дизайн: картинки загружаются в редактор с теми же номерами. */
export async function loadSharedDesign(id: string): Promise<SharedDesign> {
  if (!cloudEnabled()) throw new ShareError('cloud not configured')
  const res = await fetch(publicUrl(`${id}/design.json`))
  if (!res.ok) throw new ShareError(`design ${res.status}`)
  const data = (await res.json()) as SharedFile
  if (data?.format !== FORMAT || typeof data.garmentId !== 'string' || typeof data.fabricColor !== 'string') {
    throw new ShareError('bad format')
  }
  const design = {} as Design
  for (const p of PRINT_PIECE_IDS) {
    design[p] = (Array.isArray(data.design?.[p]) ? data.design[p] : []).filter(isPrintItem).map((it) => ({
      id: it.id, imageId: it.imageId, cx: it.cx, cy: it.cy, widthMm: it.widthMm, heightMm: it.heightMm, angle: it.angle,
      zoneId: typeof it.zoneId === 'string' ? it.zoneId : null,
      effect: cleanEffect(it.effect),
    }))
  }
  for (const [imageId, meta] of Object.entries(data.images ?? {})) {
    if (!IMAGE_ID_RE.test(imageId) || !/^[A-Za-z0-9_-]+\.(png|svg)$/.test(meta.file)) continue
    const r = await fetch(publicUrl(`${id}/${meta.file}`))
    if (!r.ok) throw new ShareError(`image ${r.status}`)
    const blob = await r.blob()
    const type = meta.kind === 'svg' ? 'image/svg+xml' : 'image/png'
    await loadPrintImage(new File([blob], meta.name || meta.file, { type }), imageId)
  }
  // принты без картинки не показываем
  for (const p of PRINT_PIECE_IDS) design[p] = design[p].filter((it) => getImage(it.imageId))
  const fabricColor = /^#[0-9a-fA-F]{6}$/.test(data.fabricColor) ? data.fabricColor : '#ffffff'
  return { garmentId: data.garmentId, fabricColor, design }
}

function isPrintItem(v: unknown): v is PrintItem {
  const it = v as PrintItem
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  return (
    !!it && typeof it.id === 'string' && typeof it.imageId === 'string' &&
    num(it.cx) && num(it.cy) && num(it.widthMm) && num(it.heightMm) && num(it.angle) &&
    it.widthMm > 0 && it.heightMm > 0
  )
}

/** Эффект из файла: только известный режим и числа, остальное — по умолчанию. */
function cleanEffect(v: unknown): PrintEffect | null {
  const e = v as Partial<PrintEffect> | null
  if (!e || typeof e !== 'object' || !e.mode || !(e.mode in EFFECT_DEFAULTS)) return null
  const d = EFFECT_DEFAULTS[e.mode]
  const n = (x: unknown, def: number) => (typeof x === 'number' && Number.isFinite(x) ? x : def)
  return { mode: e.mode, lpi: n(e.lpi, d.lpi), angle: n(e.angle, d.angle), amount: n(e.amount, d.amount), grainMm: n(e.grainMm, d.grainMm), seed: n(e.seed, d.seed) }
}
