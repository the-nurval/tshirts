import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import type { Crop } from '../editor/design'
import type { PrintImage } from '../editor/images'

const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 }
/** Самая маленькая рамка — доля стороны картинки. */
const MIN = 0.02

type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'move'

/**
 * Окно обрезки: картинка целиком, поверх — рамка с четырьмя углами. Рамку можно тянуть за углы
 * и двигать целиком (мышью и пальцем). Исходный файл не меняется — запоминается только участок.
 */
export function CropDialog({ img, crop, onApply, onClose }: {
  img: PrintImage
  crop: Crop | undefined
  onApply: (crop: Crop | null) => void
  onClose: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState<Crop>(crop ?? FULL)
  const frameRef = useRef<HTMLDivElement>(null)
  // Размер картинки в окне: целиком, с сохранением пропорций
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = frameRef.current!
    const fit = () => {
      const cs = getComputedStyle(el)
      const availW = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      const availH = Math.min(480, window.innerHeight * 0.5)
      const k = Math.min(availW / img.widthPx, availH / img.heightPx)
      setBox({ w: Math.max(1, Math.floor(img.widthPx * k)), h: Math.max(1, Math.floor(img.heightPx * k)) })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [img])
  const drag = useRef<{ handle: Handle; id: number; startX: number; startY: number; start: Crop } | null>(null)

  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])

  const onDown = (handle: Handle) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    stageRef.current!.setPointerCapture(e.pointerId)
    drag.current = { handle, id: e.pointerId, startX: e.clientX, startY: e.clientY, start: rect }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const box = stageRef.current!.getBoundingClientRect()
    const dx = (e.clientX - d.startX) / box.width
    const dy = (e.clientY - d.startY) / box.height
    const s = d.start
    if (d.handle === 'move') {
      setRect({ ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) })
      return
    }
    let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h
    if (d.handle.includes('w')) x0 = clamp(x0 + dx, 0, x1 - MIN)
    if (d.handle.includes('e')) x1 = clamp(x1 + dx, x0 + MIN, 1)
    if (d.handle.includes('n')) y0 = clamp(y0 + dy, 0, y1 - MIN)
    if (d.handle.includes('s')) y1 = clamp(y1 + dy, y0 + MIN, 1)
    setRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
  }
  const onUp = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null
  }

  const isFull = rect.x <= 1e-4 && rect.y <= 1e-4 && rect.w >= 1 - 1e-4 && rect.h >= 1 - 1e-4
  const pxW = Math.round(rect.w * img.widthPx)
  const pxH = Math.round(rect.h * img.heightPx)
  const pct = (v: number) => `${v * 100}%`

  return (
    <dialog ref={ref} className="dialog crop-dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 className="card-title">{t.cropTitle}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t.close}>
            <span aria-hidden="true" className="icon-text">×</span>
          </button>
        </div>
        <p className="dialog-text">{t.cropHint}</p>
        <div className="crop-frame" ref={frameRef}>
          <div
            ref={stageRef}
            className="crop-stage"
            style={{ width: box.w, height: box.h }}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            <img src={img.element.src} alt="" draggable={false} />
            <div
              className="crop-rect"
              style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
              onPointerDown={onDown('move')}
            >
              {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                <span key={h} className={`crop-handle is-${h}`} onPointerDown={onDown(h)} />
              ))}
            </div>
          </div>
        </div>
        {img.kind === 'png' && <p className="field-hint crop-size">{pxW} × {pxH} px</p>}
        <div className="crop-actions">
          <button type="button" className="button" onClick={() => setRect(trimBox(img) ?? FULL)}>
            {t.cropTrim}
          </button>
          <button type="button" className="button" disabled={isFull} onClick={() => setRect(FULL)}>
            {t.cropReset}
          </button>
        </div>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t.cancel}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              onApply(isFull ? null : rect)
              onClose()
            }}
          >
            {t.cropDone}
          </button>
        </div>
      </div>
    </dialog>
  )
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

/** Габарит непрозрачной части картинки (в долях) — «убрать пустые края». */
function trimBox(img: PrintImage): Crop | null {
  const k = Math.min(1, 2048 / Math.max(img.widthPx, img.heightPx))
  const w = Math.max(1, Math.round(img.widthPx * k))
  const h = Math.max(1, Math.round(img.heightPx * k))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img.element, 0, 0, w, h)
  const px = ctx.getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  c.width = c.height = 0
  if (x1 < 0) return null
  // На пиксель шире с каждой стороны — чтобы не срезать сглаженный край
  x0 = Math.max(0, x0 - 1)
  y0 = Math.max(0, y0 - 1)
  x1 = Math.min(w, x1 + 2)
  y1 = Math.min(h, y1 + 2)
  return { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h }
}
