/**
 * Дизайн по ссылке (QR-код на мокапе): дизайн сохраняется в облако, ссылка открывает его на сайте.
 * В облаке (Cloudinary, файлы как есть — raw) у дизайна: <id>.json (изделие, цвет ткани, принты, адреса картинок)
 * и исходные файлы картинок. Перезаписать загруженное публичная загрузка не может.
 * Сохранённое не меняется: правки после открытия по ссылке сохраняются новым мокапом с новым QR-кодом.
 * Номер заказа в облако не отправляем: по ссылке его видел бы любой.
 */
import { CLOUD, cloudEnabled } from '../config/cloud'
import { PRINT_PIECE_IDS, type Crop, type Design, type PrintItem } from './design'
import { isTextSpec } from './text'
import { EFFECT_DEFAULTS, type PrintEffect } from './effects'
import { getImage, loadPrintImage } from './images'

const FORMAT = 'tshirts-design'
const VERSION = 1
/** Параметр адреса с номером дизайна: …/tshirts/?d=<id> */
export const SHARE_PARAM = 'd'
/** Номер дизайна = public_id файла .json в Cloudinary (без .json); может содержать папку. */
const ID_RE = /^(?!.*\.\.)[A-Za-z0-9_\-/]{10,100}$/
const IMAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

interface SharedFile {
  format: typeof FORMAT
  version: number
  garmentId: string
  fabricColor: string
  design: Design
  images: Record<string, { name: string; kind: 'png' | 'svg'; url: string }>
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

const API = () => `https://api.cloudinary.com/v1_1/${CLOUD.cloudName}/raw/upload`
const RES_PREFIX = () => `https://res.cloudinary.com/${CLOUD.cloudName}/raw/upload/`
const designUrl = (id: string) => `${RES_PREFIX()}${id}.json`

/** Загрузить файл как есть; вернуть public_id и адрес. */
async function upload(body: Blob, name: string, publicId?: string): Promise<{ publicId: string; url: string }> {
  const form = new FormData()
  form.append('file', body, name)
  form.append('upload_preset', CLOUD.uploadPreset)
  if (publicId) form.append('public_id', publicId)
  const res = await fetch(API(), { method: 'POST', body: form })
  if (!res.ok) throw new ShareError(`upload ${res.status}`)
  const out = (await res.json()) as { public_id?: string; secure_url?: string; existing?: boolean }
  if (!out.public_id || !out.secure_url) throw new ShareError('upload: bad answer')
  // такое имя уже занято (старое не перезаписывается) — это был бы чужой файл
  if (out.existing) throw new ShareError('upload: name taken')
  return { publicId: out.public_id, url: out.secure_url }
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
    const file = `${id}_${imageId}.${img.kind}`
    const { url } = await upload(img.file, file, file)
    images[imageId] = { name: img.name, kind: img.kind, url }
  }
  const data: SharedFile = { format: FORMAT, version: VERSION, garmentId, fabricColor, design, images }
  const saved = await upload(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${id}.json`, `${id}.json`)
  const url = shareUrl(saved.publicId.replace(/\.json$/, ''))
  last = { design, garmentId, fabricColor, url }
  return url
}

/** Открыть сохранённый дизайн: картинки загружаются в редактор с теми же номерами. */
export async function loadSharedDesign(id: string): Promise<SharedDesign> {
  if (!cloudEnabled()) throw new ShareError('cloud not configured')
  const res = await fetch(designUrl(id))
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
      ...(it.flipX === true ? { flipX: true } : {}),
      ...(it.hidden === true ? { hidden: true } : {}),
      ...(cleanCrop(it.crop) ? { crop: cleanCrop(it.crop)! } : {}),
      ...(isTextSpec(it.text) ? { text: { content: it.text.content, font: it.text.font, bold: it.text.bold, color: it.text.color, spacing: it.text.spacing, align: it.text.align } } : {}),
    }))
  }
  for (const [imageId, meta] of Object.entries(data.images ?? {})) {
    // картинки берём только из нашего облака
    if (!IMAGE_ID_RE.test(imageId) || typeof meta?.url !== 'string' || !meta.url.startsWith(RES_PREFIX())) continue
    const r = await fetch(meta.url)
    if (!r.ok) throw new ShareError(`image ${r.status}`)
    const blob = await r.blob()
    const type = meta.kind === 'svg' ? 'image/svg+xml' : 'image/png'
    await loadPrintImage(new File([blob], meta.name || `${imageId}.${meta.kind}`, { type }), imageId)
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

/** Обрезка из файла: четыре числа в пределах картинки, иначе — без обрезки. */
function cleanCrop(v: unknown): Crop | null {
  const c = v as Crop | null
  if (!c || typeof c !== 'object') return null
  const ok = [c.x, c.y, c.w, c.h].every((n) => typeof n === 'number' && Number.isFinite(n))
  if (!ok || c.x < 0 || c.y < 0 || c.w <= 0 || c.h <= 0 || c.x + c.w > 1.0001 || c.y + c.h > 1.0001) return null
  return { x: c.x, y: c.y, w: c.w, h: c.h }
}

/** Эффект из файла: только известный режим и числа, остальное — по умолчанию. */
function cleanEffect(v: unknown): PrintEffect | null {
  const e = v as Partial<PrintEffect> | null
  if (!e || typeof e !== 'object' || !e.mode || !(e.mode in EFFECT_DEFAULTS)) return null
  const d = EFFECT_DEFAULTS[e.mode]
  const n = (x: unknown, def: number) => (typeof x === 'number' && Number.isFinite(x) ? x : def)
  return { mode: e.mode, lpi: n(e.lpi, d.lpi), angle: n(e.angle, d.angle), amount: n(e.amount, d.amount), grainMm: n(e.grainMm, d.grainMm), seed: n(e.seed, d.seed) }
}
