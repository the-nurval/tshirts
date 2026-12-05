import menM from './garments/men_m.json'
import indexJson from './garments/index.json'

export type PieceId = 'front' | 'back' | 'sleeve_left' | 'sleeve_right' | 'neck'
export type GarmentKind = 'men' | 'women'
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
  size: GarmentSize
  fit: string
  measurements: Record<string, number | string>
  pieces: GarmentPiece[]
}

export interface GarmentIndexEntry {
  /** например women_s */
  id: string
  kind: GarmentKind
  size: GarmentSize
  fit: string
  chestHalf: number
  sleeveBicepHalf: number
}

/** Все собранные футболки (генерирует tools/garment/index.py). */
export const garmentIndex = indexJson as GarmentIndexEntry[]
export const DEFAULT_GARMENT_ID = 'men_m'

export function garmentId(kind: GarmentKind, size: GarmentSize) {
  return `${kind}_${size.toLowerCase()}`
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
  return `${import.meta.env.BASE_URL}models/tshirt_${id}.glb`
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
export function garmentSlug(g: { kind: GarmentKind; size: GarmentSize }) {
  return `${g.kind}-${g.size}`
}
