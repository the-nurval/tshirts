import { useEffect, useRef } from 'react'
import { Canvas, Circle, FabricImage, Line, Polygon, type FabricObject, type TPointerEventInfo } from 'fabric'
import { pieceById, pieceReference, rotatedHalfSize, type DesignAction, type PrintItem, type PrintPieceId } from '../editor/design'
import { cropPx, getImage } from '../editor/images'
import { cachedEffect } from '../editor/effects'
import { isPrintOk, pickZone, zoneById, zoneOverflowMm, zoneRect, zonesForPiece, type PrintZone } from '../editor/zones'

interface Props {
  piece: PrintPieceId
  /** Текущая футболка: при смене перерисовываем контур детали */
  garmentId: string
  items: PrintItem[]
  fabricColor: string
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** gesture — промежуточный шаг перетаскивания/масштаба/поворота; onCommit — жест закончен (один шаг отмены). */
  dispatch: (a: DesignAction, opts?: { gesture?: boolean }) => void
  onCommit: () => void
  /** Подпись зоны на выкройке: короткая (название) или полная (с максимальным размером). */
  zoneLabel: (zone: PrintZone, full: boolean) => string
}

type Tagged = FabricObject & { printId?: string; guide?: boolean }

const PADDING_PX = 16
const ACCENT = '#2f6fed'
const DANGER = '#c0392b'
const GUIDE = '#9a9a94'
/** Радиус «магнита» к центру и верху зоны, в пикселях экрана. */
const SNAP_PX = 10

/**
 * Редактор одной детали. Холст Fabric работает прямо в миллиметрах: масштаб «пиксели на мм»
 * задаёт viewportTransform, поэтому координаты объектов — это сразу мм детали.
 * Источник правды — состояние React (design); Fabric только показывает и сообщает об изменениях.
 */
export function PatternEditor({ piece, garmentId, items, fabricColor, selectedId, onSelect, dispatch, onCommit, zoneLabel }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<Canvas | null>(null)
  const outlineRef = useRef<Polygon | null>(null)
  /** Идёт масштабирование мышью/пальцем — картинку с эффектом пересчитаем, когда отпустят. */
  const scalingRef = useRef(false)
  const cb = useRef({ onSelect, dispatch, onCommit, piece, items, selectedId, zoneLabel })
  cb.current = { onSelect, dispatch, onCommit, piece, items, selectedId, zoneLabel }

  // Создание холста (один раз)
  useEffect(() => {
    const host = hostRef.current!
    const el = document.createElement('canvas')
    host.appendChild(el)
    const canvas = new Canvas(el, {
      selection: false,
      preserveObjectStacking: true,
      uniformScaling: true,
      backgroundColor: 'transparent',
    })
    // Shift в Fabric по умолчанию добавляет объект к выделению — у нас всегда один принт, Shift нужен для других жестов.
    ;(canvas as unknown as { selectionKey: null }).selectionKey = null
    canvasRef.current = canvas

    const fit = () => {
      const { width, height } = host.getBoundingClientRect()
      if (width < 1 || height < 1) return
      canvas.setDimensions({ width, height })
      const p = pieceById(cb.current.piece)
      const z = Math.min((width - 2 * PADDING_PX) / p.widthMm, (height - 2 * PADDING_PX) / p.heightMm)
      canvas.setViewportTransform([z, 0, 0, z, (width - p.widthMm * z) / 2, (height - p.heightMm * z) / 2])
      canvas.requestRenderAll()
    }
    const ro = new ResizeObserver(fit)
    ro.observe(host)
    ;(canvas as Canvas & { fitToHost?: () => void }).fitToHost = fit

    const candidate = (obj: Tagged): PrintItem | null => {
      const it = cb.current.items.find((i) => i.id === obj.printId)
      if (!it) return null
      const img = obj as unknown as FabricImage
      return {
        ...it,
        cx: obj.left,
        cy: obj.top,
        widthMm: img.width * obj.scaleX,
        heightMm: img.height * obj.scaleY,
        angle: normAngle(obj.angle),
      }
    }

    // Привязка: центр принта — к центральной линии зоны, верхний край — к верху зоны.
    const snap = (obj: Tagged, axes = { x: true, y: true }) => {
      const probe = candidate(obj)
      const zone = probe && zoneById(pickZone(cb.current.piece, probe))
      if (!probe || !zone) return
      const r = zoneRect(zone)
      const thr = SNAP_PX / canvas.getZoom()
      const { halfH } = rotatedHalfSize(probe)
      if (axes.x && Math.abs(obj.left - r.cx) < thr) obj.set({ left: r.cx })
      if (axes.y && Math.abs(obj.top - halfH - r.y) < thr) obj.set({ top: r.y + halfH })
      obj.setCoords()
    }

    const report = (obj: Tagged | undefined, gesture = true) => {
      if (!obj?.printId) return
      const next = candidate(obj)
      if (!next) return
      const { id: _id, imageId: _img, ...patch } = next
      cb.current.dispatch({
        type: 'update',
        piece: cb.current.piece,
        id: obj.printId,
        patch: { ...patch, zoneId: pickZone(cb.current.piece, next) },
      }, { gesture })
    }

    const onTransform = (e: { target: FabricObject }) => report(e.target as Tagged)
    canvas.on('object:moving', (e) => {
      const obj = e.target as Tagged
      const ev = e.e as MouseEvent
      const start = e.transform?.original
      const axes = { x: true, y: true }
      // Shift — только по горизонтали или вертикали (по большему смещению от начала)
      if (ev.shiftKey && start) {
        if (Math.abs(obj.left - start.left) >= Math.abs(obj.top - start.top)) {
          obj.set({ top: start.top })
          axes.y = false
        } else {
          obj.set({ left: start.left })
          axes.x = false
        }
        obj.setCoords()
      }
      // Ctrl (Cmd) — без привязки
      if (!(ev.ctrlKey || ev.metaKey)) snap(obj, axes)
      report(obj)
    })
    canvas.on('object:scaling', (e) => {
      scalingRef.current = true
      onTransform(e)
    })
    canvas.on('object:rotating', (e) => {
      // Shift — поворот шагами по 15°
      if ((e.e as MouseEvent).shiftKey) {
        e.target.set({ angle: Math.round(e.target.angle / 15) * 15 })
        e.target.setCoords()
      }
      onTransform(e)
    })
    canvas.on('object:modified', (e) => {
      scalingRef.current = false
      onTransform(e)
      cb.current.onCommit()
    })

    // Зоны печати рисуем поверх выкройки и принтов: рамка, подпись, красная — если принт вылез.
    canvas.on('after:render', ({ ctx }) => {
      const { piece: pid, items: list, selectedId: sel, zoneLabel: label } = cb.current
      const vpt = canvas.viewportTransform
      const r = canvas.getRetinaScaling()
      const selectedZone = list.find((i) => i.id === sel)?.zoneId ?? null
      ctx.save()
      ctx.setTransform(r, 0, 0, r, 0, 0)
      ctx.font = '500 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
      ctx.textBaseline = 'bottom'
      // Сначала выделенная или проблемная зона — её подпись важнее; подписи, которые бы наложились, пропускаем.
      const isBad = (zone: PrintZone) => list.some((i) => i.zoneId === zone.id && zoneOverflowMm(i, zone) > 0)
      const ordered = zonesForPiece(pid)
        .map((zone) => ({ zone, bad: isBad(zone), active: zone.id === selectedZone }))
        .sort((a, b) => Number(b.bad || b.active) - Number(a.bad || a.active))
      const placed: { x: number; y: number; w: number; h: number }[] = []
      for (const { zone, bad, active } of ordered) {
        const zr = zoneRect(zone)
        const x = vpt[0] * zr.x + vpt[4]
        const y = vpt[3] * zr.y + vpt[5]
        const w = vpt[0] * zr.w
        const h = vpt[3] * zr.h
        const color = bad ? DANGER : active ? ACCENT : GUIDE
        ctx.strokeStyle = color
        ctx.lineWidth = bad || active ? 1.5 : 1
        ctx.setLineDash([4, 4])
        ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h))
        if (bad) {
          ctx.fillStyle = 'rgb(192 57 43 / 0.06)'
          ctx.fillRect(x, y, w, h)
        }
        const text = label(zone, bad || active)
        const box = { x: Math.round(x), y: Math.round(y) - 18, w: ctx.measureText(text).width, h: 16 }
        const overlaps = placed.some((q) => box.x < q.x + q.w + 4 && q.x < box.x + box.w + 4 && box.y < q.y + q.h && q.y < box.y + box.h)
        if (overlaps) continue
        placed.push(box)
        ctx.fillStyle = color
        ctx.fillText(text, box.x, Math.round(y) - 2)
      }
      ctx.restore()
    })
    canvas.on('selection:created', (e) => cb.current.onSelect((e.selected[0] as Tagged)?.printId ?? null))
    canvas.on('selection:updated', (e) => cb.current.onSelect((e.selected[0] as Tagged)?.printId ?? null))
    canvas.on('selection:cleared', () => cb.current.onSelect(null))
    canvas.on('mouse:down', (e: TPointerEventInfo) => {
      if (!e.target) cb.current.onSelect(null)
    })

    return () => {
      ro.disconnect()
      canvasRef.current = null
      outlineRef.current = null
      void canvas.dispose()
      host.replaceChildren()
    }
  }, [])

  // Смена детали: контур, центральная линия, опорная точка
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    for (const o of canvas.getObjects()) canvas.remove(o)
    const p = pieceById(piece)
    const ref = pieceReference(p)
    const outline = new Polygon(
      p.outline.map(([x, y]) => ({ x, y })),
      {
        left: 0, top: 0, originX: 'left', originY: 'top',
        fill: fabricColor, stroke: GUIDE, strokeWidth: 1, strokeUniform: true,
        selectable: false, evented: false, objectCaching: false,
      },
    )
    // Polygon сам сдвигает точки к своему габариту — возвращаем на место
    const minX = Math.min(...p.outline.map((q) => q[0]))
    const minY = Math.min(...p.outline.map((q) => q[1]))
    outline.set({ left: minX, top: minY })
    const centre = new Line([ref.centreX, 0, ref.centreX, p.heightMm], {
      stroke: GUIDE, strokeWidth: 1, strokeUniform: true, strokeDashArray: [6, 6],
      selectable: false, evented: false, objectCaching: false,
    })
    const mark = new Circle({
      left: ref.centreX, top: ref.topY, originX: 'center', originY: 'center', radius: 4,
      fill: ACCENT, selectable: false, evented: false,
    })
    for (const o of [outline, centre, mark] as Tagged[]) {
      o.guide = true
      canvas.add(o)
    }
    outlineRef.current = outline
    ;(canvas as Canvas & { fitToHost?: () => void }).fitToHost?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- цвет обновляется отдельным эффектом
  }, [piece, garmentId])

  useEffect(() => {
    outlineRef.current?.set({ fill: fabricColor })
    canvasRef.current?.requestRenderAll()
  }, [fabricColor, piece, garmentId])

  // Принты: добавляем/удаляем объекты по списку id; положение берём из состояния,
  // только если объект сейчас не перетаскивают (чтобы не мешать Fabric).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const existing = new Map<string, FabricImage>()
    for (const o of canvas.getObjects() as Tagged[]) {
      if (o.printId) existing.set(o.printId, o as unknown as FabricImage)
    }
    const ids = new Set(items.map((it) => it.id))
    for (const [id, o] of existing) {
      if (!ids.has(id)) {
        canvas.remove(o)
        existing.delete(id)
      }
    }
    for (const it of items) {
      let obj = existing.get(it.id)
      const img = getImage(it.imageId)
      if (!img) continue
      if (!obj) {
        obj = new FabricImage(img.element, {
          originX: 'center', originY: 'center',
          lockSkewingX: true, lockSkewingY: true, lockScalingFlip: true,
          borderColor: ACCENT, cornerColor: '#ffffff', cornerStrokeColor: ACCENT,
          transparentCorners: false, cornerSize: 12, touchCornerSize: 32, borderScaleFactor: 1.5,
          padding: 0,
        })
        obj.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false })
        ;(obj as unknown as Tagged).printId = it.id
        canvas.add(obj)
        existing.set(it.id, obj)
      }
      // Принт с эффектом показываем уже растрированным (в масштабе экрана точки сольются в «мягкий» тон, в лупе видно детально)
      const wantEl: HTMLImageElement | HTMLCanvasElement = it.effect
        ? (scalingRef.current && obj.getElement() !== img.element
            ? (obj.getElement() as HTMLCanvasElement)
            : cachedEffect(img, it.widthMm, it.heightMm, it.effect, Math.min(4, 1536 / Math.max(it.widthMm, it.heightMm)), it.crop))
        : img.element
      if (obj.getElement() !== wantEl) obj.setElement(wantEl)
      // Обрезка: у картинки — участок по crop, у растрированного эффекта (он уже обрезан) — весь холст
      const part =
        wantEl === img.element
          ? (() => {
              const c = cropPx(img, it.crop)
              return { cropX: c.sx, cropY: c.sy, width: c.sw, height: c.sh }
            })()
          : { cropX: 0, cropY: 0, width: wantEl.width, height: wantEl.height }
      if (obj.cropX !== part.cropX || obj.cropY !== part.cropY || obj.width !== part.width || obj.height !== part.height) {
        obj.set(part)
        obj.set({ scaleX: it.widthMm / obj.width, scaleY: it.heightMm / obj.height })
        obj.setCoords()
      }
      // Во время перетаскивания состояние и так взято из этого объекта — значения совпадут, и мы его не трогаем.
      const same =
        Math.abs(obj.left - it.cx) < 1e-6 &&
        Math.abs(obj.top - it.cy) < 1e-6 &&
        Math.abs(normAngle(obj.angle) - it.angle) < 1e-6 &&
        obj.flipX === !!it.flipX &&
        Math.abs(obj.width * obj.scaleX - it.widthMm) < 1e-6 &&
        Math.abs(obj.height * obj.scaleY - it.heightMm) < 1e-6
      if (!same) {
        obj.set({ left: it.cx, top: it.cy, angle: it.angle, flipX: !!it.flipX, scaleX: it.widthMm / obj.width, scaleY: it.heightMm / obj.height })
        obj.setCoords()
      }
      const color = isPrintOk(it) ? ACCENT : DANGER
      obj.set({ borderColor: color, cornerStrokeColor: color, visible: !it.hidden, evented: !it.hidden, selectable: !it.hidden })
    }
    // Порядок слоёв: последний в списке — сверху
    const objs = canvas.getObjects()
    const order = items.map((it) => existing.get(it.id)).filter((o): o is FabricImage => !!o)
    const pos = order.map((o) => objs.indexOf(o))
    if (pos.some((p, i) => i > 0 && p < pos[i - 1])) order.forEach((o) => canvas.bringObjectToFront(o))
    canvas.requestRenderAll()
  }, [items, piece, garmentId])

  // Выделение из состояния (например, сброс после удаления)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const active = canvas.getActiveObject() as Tagged | undefined
    if ((active?.printId ?? null) === selectedId) return
    const target = (canvas.getObjects() as Tagged[]).find((o) => o.printId && o.printId === selectedId)
    if (target) canvas.setActiveObject(target)
    else canvas.discardActiveObject()
    canvas.requestRenderAll()
  }, [selectedId, items])

  return <div className="editor-canvas" ref={hostRef} data-tour="editor" />
}

function normAngle(a: number) {
  let v = a % 360
  if (v > 180) v -= 360
  if (v <= -180) v += 360
  return v
}
