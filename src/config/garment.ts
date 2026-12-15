import menM from './garments/men_m.json'
import indexJson from './garments/index.json'

export type PieceId =
  | 'front' | 'back' | 'sleeve_left' | 'sleeve_right' | 'hood_left' | 'hood_right'
  | 'neck' | 'hem_rib' | 'cuff_left' | 'cuff_right'
  // толстовки — только для 3D
  | 'hood_center' | 'hood_band' | 'hood_lining' | 'side_left' | 'side_right' | 'pocket' | 'cord' | 'zip' | 'zip_pull' | 'lining'
  // шоппер
  | 'handle'
/** unisex — изделия без мужского и женского кроя (шоппер) */
export type GarmentKind = 'men' | 'women' | 'unisex'
export type GarmentProduct = 'tshirt' | 'sweatshirt' | 'hoodie' | 'hoodie_oversize' | 'hoodie_zip' | 'bag'
export type GarmentSize = 'XS' | 'S' | 'M' | 'L' | 'XL'

export interface GarmentPiece {
  id: PieceId
  name: string
  /** Имя материала в GLB. */
  material: string
  printable: boolean
  widthMm: number
  heightMm: number
  /** Контур детали, мм от левого верхнего угла габарита, ось y вниз. */
  outline: [number, number][]
  landmarks: Record<string, [number, number]>
}

export interface GarmentConfig {
  kind: GarmentKind
  product?: GarmentProduct
  size: GarmentSize
  fit: string
  measurements: Record<string, number | string>
  pieces: GarmentPiece[]
}

export interface GarmentIndexEntry {
  /** например women_s */
  id: string
  product: GarmentProduct
  kind: GarmentKind
  size: GarmentSize
  fit: string
  chestHalf: number
  sleeveBicepHalf: number
}

/** Все собранные футболки (генерирует tools/garment/index.py). */
export const garmentIndex = indexJson as GarmentIndexEntry[]
export const DEFAULT_GARMENT_ID = 'men_m'

/** id изделия: футболки — men_m (как раньше), свитшоты — sweatshirt_men_m, толстовки — hoodie_men_m, hoodie_zip_men_m */
export function garmentId(product: GarmentProduct, kind: GarmentKind, size: GarmentSize) {
  const base = `${kind}_${size.toLowerCase()}`
  return product === 'tshirt' ? base : `${product}_${base}`
}

/**
 * Ближайшее собранное изделие: если такого сочетания нет (например, женского свитшота),
 * берём тот же вид изделия с другим кроем, размер — тот же или M.
 */
export function resolveGarmentId(product: GarmentProduct, kind: GarmentKind, size: GarmentSize) {
  const pool = garmentIndex.filter((g) => g.product === product)
  const sameKind = pool.filter((g) => g.kind === kind)
  const kinds = sameKind.length ? sameKind : pool.filter((g) => g.kind === pool[0]?.kind)
  const hit = kinds.find((g) => g.size === size) ?? kinds.find((g) => g.size === 'M') ?? kinds[0]
  return hit ? hit.id : garmentId(product, kind, size)
}

/** Крои (мужской/женский), собранные для этого изделия */
export function availableKinds(product: GarmentProduct): GarmentKind[] {
  return (['men', 'women'] as const).filter((k) => garmentIndex.some((g) => g.product === product && g.kind === k))
}

/** Изделия, для которых есть собранные модели */
export function availableProducts(): GarmentProduct[] {
  return (['tshirt', 'sweatshirt', 'hoodie', 'hoodie_oversize', 'hoodie_zip', 'bag'] as const).filter((p) => garmentIndex.some((g) => g.product === p))
}

export function garmentEntry(id: string) {
  return garmentIndex.find((g) => g.id === id)!
}

// Выкройки подгружаются по требованию — в основной бандл попадает только футболка по умолчанию.
const loaders = import.meta.glob<GarmentConfig>('./garments/*_*.json', { import: 'default' })
const loaded = new Map<string, GarmentConfig>([[DEFAULT_GARMENT_ID, menM as unknown as GarmentConfig]])

export async function loadGarment(id: string): Promise<GarmentConfig> {
  const hit = loaded.get(id)
  if (hit) return hit
  const cfg = await loaders[`./garments/${id}.json`]()
  loaded.set(id, cfg)
  return cfg
}

/** Путь к 3D-модели (относительно base, чтобы работало и на поддомене, и в подпапке). */
export function modelUrl(id: string) {
  const file = garmentEntry(id).product === 'tshirt' ? `tshirt_${id}` : id
  return `${import.meta.env.BASE_URL}models/${file}.glb`
}

/**
 * Текущая футболка. Детали, опорные точки и зоны считаются от неё; App меняет её вместе со своим состоянием.
 */
let active: GarmentConfig = loaded.get(DEFAULT_GARMENT_ID)!
export function activeGarment() {
  return active
}
export function setActiveGarment(g: GarmentConfig) {
  active = g
}

/** Метка футболки для имён файлов: men-M, women-S */
export function garmentSlug(g: { kind: GarmentKind; size: GarmentSize; product?: GarmentProduct }) {
  if (g.product === 'bag') return 'bag'
  const base = `${g.kind}-${g.size}`
  return !g.product || g.product === 'tshirt' ? base : `${g.product}-${base}`
}
