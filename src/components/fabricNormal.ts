import * as THREE from 'three'

/** Размер плитки фактуры на ткани, мм: в ней WALES петельных столбиков и COURSES рядов. */
export const KNIT_TILE_MM = 6
const WALES = 6
const COURSES = 8
const SIZE = 256

let shared: THREE.CanvasTexture | null = null

/**
 * Карта нормалей кулирной глади (обычный футболочный трикотаж): столбики из V-образных петель.
 * Рисуется один раз процедурно — без внешних файлов. Видна только вблизи, издалека даёт мягкую «живую» поверхность.
 */
function knitNormalTexture(): THREE.CanvasTexture {
  if (shared) return shared
  const h = new Float32Array(SIZE * SIZE)
  const ww = SIZE / WALES
  const ch = SIZE / COURSES
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Координаты внутри одной петли: u от -1 до 1 поперёк столбика, v от 0 до 1 вдоль ряда
      const u = ((x % ww) / ww) * 2 - 1
      const v = (y % ch) / ch
      // Каждая петля — две наклонные «ножки» (лево и право), вместе похожи на V
      const leg = (side: number) => {
        const cx = side * (0.45 - 0.25 * v)
        const d = (u - cx) / 0.42
        return Math.max(0, 1 - d * d)
      }
      const bump = Math.max(leg(-1), leg(1)) * (0.75 + 0.25 * Math.sin(Math.PI * v))
      h[y * SIZE + x] = bump
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(SIZE, SIZE)
  const at = (x: number, y: number) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]
  const strength = 2.2
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const i = (y * SIZE + x) * 4
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.NoColorSpace
  tex.anisotropy = 8
  tex.flipY = false // UV из glTF: v растёт вниз
  shared = tex
  return tex
}

/** Фактура для детали размером widthMm × heightMm (UV детали — от 0 до 1 по габариту). */
export function knitNormalFor(widthMm: number, heightMm: number): THREE.Texture {
  const t = knitNormalTexture().clone()
  t.repeat.set(widthMm / KNIT_TILE_MM, heightMm / KNIT_TILE_MM)
  t.needsUpdate = true
  return t
}
