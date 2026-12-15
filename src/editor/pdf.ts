/**
 * Простейший PDF: каждая страница — одна картинка JPEG на весь лист A4.
 * Кириллица и любые шрифты уже нарисованы на картинке, поэтому шрифты в PDF не нужны.
 */

const A4_PT = { w: 595.28, h: 841.89 }

export async function canvasesToPdf(pages: HTMLCanvasElement[], quality = 0.9): Promise<Blob> {
  const jpegs: { data: Uint8Array; w: number; h: number }[] = []
  for (const c of pages) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality))
    if (!blob) throw new Error('jpeg')
    jpegs.push({ data: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height })
  }

  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let size = 0
  const push = (p: Uint8Array | string) => {
    const b = typeof p === 'string' ? enc.encode(p) : p
    parts.push(b)
    size += b.length
  }
  const obj = (n: number, body: () => void) => {
    offsets[n] = size
    push(`${n} 0 obj\n`)
    body()
    push('\nendobj\n')
  }

  // 1 — каталог, 2 — список страниц, дальше по три объекта на страницу: страница, содержимое, картинка
  const n = jpegs.length
  const pageObj = (i: number) => 3 + i * 3
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'))
  obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${jpegs.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`))
  jpegs.forEach((img, i) => {
    const p = pageObj(i)
    const content = `q ${A4_PT.w} 0 0 ${A4_PT.h} 0 0 cm /Im0 Do Q`
    obj(p, () =>
      push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_PT.w} ${A4_PT.h}] ` +
          `/Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`,
      ),
    )
    obj(p + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`))
    obj(p + 2, () => {
      push(
        `<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n`,
      )
      push(img.data)
      push('\nendstream')
    })
  })
  const xref = size
  const count = 3 + n * 3
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let i = 1; i < count; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
