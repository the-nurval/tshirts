/**
 * Надписи. Текст превращается в SVG со встроенным шрифтом — дальше это обычная векторная картинка принта:
 * выкройка, 3D, обрезка, эффекты и файл печати работают с ней как с загруженным SVG.
 * Шрифты лежат на сайте (public/fonts), открытая лицензия SIL OFL — тексты лицензий в public/fonts/licenses.
 */

export interface FontDef {
  id: string
  name: string
  /** Есть жирное начертание */
  bold: boolean
}

export const FONTS: FontDef[] = [
  { id: 'montserrat', name: 'Montserrat', bold: true },
  { id: 'inter', name: 'Inter', bold: true },
  { id: 'oswald', name: 'Oswald', bold: true },
  { id: 'russo-one', name: 'Russo One', bold: false },
  { id: 'unbounded', name: 'Unbounded', bold: true },
  { id: 'rubik-mono-one', name: 'Rubik Mono One', bold: false },
  { id: 'pt-serif', name: 'PT Serif', bold: true },
  { id: 'playfair-display', name: 'Playfair Display', bold: true },
  { id: 'caveat', name: 'Caveat', bold: true },
  { id: 'lobster', name: 'Lobster', bold: false },
  { id: 'ruslan-display', name: 'Ruslan Display', bold: false },
  { id: 'press-start-2p', name: 'Press Start 2P', bold: false },
]

export const DEFAULT_FONT = 'montserrat'

export type TextAlign = 'left' | 'center' | 'right'

export interface TextSpec {
  content: string
  font: string
  bold: boolean
  /** #rrggbb */
  color: string
  /** Межбуквенный интервал в долях размера шрифта (0,1 = 10 %). */
  spacing: number
  align: TextAlign
}

export const DEFAULT_TEXT: Omit<TextSpec, 'content'> = {
  font: DEFAULT_FONT,
  bold: false,
  color: '#111111',
  spacing: 0,
  align: 'center',
}

export const SPACING_LIMITS = { min: -0.1, max: 1 }

const SUBSETS = [
  { name: 'latin', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' },
  { name: 'cyrillic', range: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116' },
]

/** Размер шрифта в SVG (в его пикселях). Масштаб на изделии задаётся размером принта в мм. */
const FONT_PX = 100
const LINE_HEIGHT = 1.2

export function fontById(id: string) {
  return FONTS.find((f) => f.id === id) ?? FONTS[0]
}

const familyOf = (id: string) => `tshirts-${id}`
const weightOf = (spec: Pick<TextSpec, 'font' | 'bold'>) => (spec.bold && fontById(spec.font).bold ? 700 : 400)
const fileUrl = (id: string, subset: string, weight: number) =>
  `${import.meta.env.BASE_URL}fonts/${id}-${subset}-${weight}-normal.woff2`

const loaded = new Map<string, Promise<string>>()

/**
 * Загружает шрифт (обе части — латиница и кириллица) для страницы и возвращает CSS @font-face
 * с самим шрифтом внутри (base64) — для SVG: картинка в <img> не видит шрифты страницы.
 */
export function loadFont(id: string, weight: number): Promise<string> {
  const key = `${id}-${weight}`
  let p = loaded.get(key)
  if (!p) {
    p = (async () => {
      const css: string[] = []
      for (const s of SUBSETS) {
        const res = await fetch(fileUrl(id, s.name, weight))
        if (!res.ok) throw new Error(`font ${id} ${res.status}`)
        const buf = await res.arrayBuffer()
        const face = new FontFace(familyOf(id), buf, { weight: String(weight), unicodeRange: s.range })
        await face.load()
        document.fonts.add(face)
        css.push(
          `@font-face{font-family:'${familyOf(id)}';font-weight:${weight};unicode-range:${s.range};` +
            `src:url(data:font/woff2;base64,${toBase64(buf)}) format('woff2');}`,
        )
      }
      return css.join('')
    })()
    loaded.set(key, p)
    p.catch(() => loaded.delete(key))
  }
  return p
}

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * SVG надписи, обрезанный по самим буквам (без пустых полей) — чтобы отступы от горловины и зоны
 * считались от края текста. Размеры — в пикселях SVG.
 */
export async function renderTextSvg(spec: TextSpec): Promise<{ svg: string; widthPx: number; heightPx: number }> {
  const weight = weightOf(spec)
  const fontCss = await loadFont(spec.font, weight)
  const lines = (spec.content || ' ').split('\n')
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = `${weight} ${FONT_PX}px '${familyOf(spec.font)}'`
  const ls = spec.spacing * FONT_PX
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${ls}px`
  const hasLs = 'letterSpacing' in ctx

  const lineH = FONT_PX * LINE_HEIGHT
  const metrics = lines.map((l) => {
    const m = ctx.measureText(l || ' ')
    // Без поддержки letterSpacing в canvas добавляем интервал сами (кроме последней буквы)
    const extra = hasLs ? 0 : ls * Math.max(0, [...l].length - 1)
    // letter-spacing в SVG добавляет интервал и после последней буквы — его не считаем
    const advance = m.width + extra - (hasLs ? ls : 0)
    return { m, advance }
  })
  const blockW = Math.max(1, ...metrics.map((x) => x.advance))
  // Положение строки по горизонтали внутри блока
  const startX = (adv: number) => (spec.align === 'left' ? 0 : spec.align === 'right' ? blockW - adv : (blockW - adv) / 2)
  // Габарит по чернилам
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  metrics.forEach(({ m, advance }, i) => {
    const base = i * lineH
    const sx = startX(advance)
    x0 = Math.min(x0, sx - m.actualBoundingBoxLeft)
    x1 = Math.max(x1, sx + Math.max(m.actualBoundingBoxRight, advance))
    y0 = Math.min(y0, base - m.actualBoundingBoxAscent)
    y1 = Math.max(y1, base + m.actualBoundingBoxDescent)
  })
  if (!Number.isFinite(x0)) {
    x0 = 0
    x1 = blockW
    y0 = -FONT_PX
    y1 = 0
  }
  // Небольшой запас — чтобы сглаженные края букв не срезало
  const pad = FONT_PX * 0.04
  x0 -= pad
  x1 += pad
  y0 -= pad
  y1 += pad
  const w = Math.ceil(x1 - x0)
  const h = Math.ceil(y1 - y0)
  const texts = metrics
    .map(({ advance }, i) => {
      const x = startX(advance) - x0
      const y = i * lineH - y0
      return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}">${escapeXml(lines[i])}</text>`
    })
    .join('')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<style>${fontCss}text{font-family:'${familyOf(spec.font)}';font-weight:${weight};font-size:${FONT_PX}px;` +
    `letter-spacing:${ls}px;fill:${spec.color};white-space:pre}</style>${texts}</svg>`
  return { svg, widthPx: w, heightPx: h }
}

/** Высота одной строки на изделии по умолчанию, мм. */
export const DEFAULT_LINE_MM = 30
/** Сколько мм приходится на пиксель SVG при строке по умолчанию. */
export const DEFAULT_MM_PER_PX = DEFAULT_LINE_MM / FONT_PX

export function isTextSpec(v: unknown): v is TextSpec {
  const t = v as TextSpec
  return (
    !!t && typeof t.content === 'string' && t.content.length <= 500 && typeof t.font === 'string' &&
    FONTS.some((f) => f.id === t.font) && typeof t.bold === 'boolean' && /^#[0-9a-f]{6}$/i.test(t.color) &&
    typeof t.spacing === 'number' && Number.isFinite(t.spacing) && ['left', 'center', 'right'].includes(t.align)
  )
}
