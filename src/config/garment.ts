import garmentM from './garment.m.json'

export type PieceId = 'front' | 'back' | 'sleeve_left' | 'sleeve_right' | 'neck'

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
  size: string
  fit: string
  pieces: GarmentPiece[]
}

export const garment = garmentM as unknown as GarmentConfig

/** Путь к 3D-модели размера (относительно base, чтобы работало и на поддомене, и в подпапке). */
export const modelUrl = `${import.meta.env.BASE_URL}models/tshirt_m.glb`
