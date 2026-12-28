import { useEffect, useRef, useState } from 'react'
import { Canvas, Circle, FabricImage, Line, Point, Polygon, type FabricObject, type TPointerEventInfo } from 'fabric'
import { PRINT_PIECE_IDS, pieceById, pieceReference, rotatedHalfSize, type Design, type DesignAction, type PrintItem, type PrintPieceId } from '../editor/design'
import { cropPx, getImage } from '../editor/images'
import { cachedEffect } from '../editor/effects'
import { GAP_X_MM, LABEL_SPACE_MM, insidePolygon, patternLayout, type PieceBox } from '../editor/layout'
import { isPrintOk, pickZone, zoneById, zoneOverflowMm, zoneRect, zonesForPiece, type PrintZone } from '../editor/zones'
import { useT } from '../i18n'

/** Что показать целиком: все детали или одну. */
export type PatternFocus = { target: PrintPieceId | 'all'; seq: number }

interface Props {
  /** Принты по деталям текущего изделия. */
  design: Design
  /** Текущее изделие: при смене перерисовываем лист */
  garmentId: string
  fabricColor: string
  selectedId: string | null
  /** Деталь, куда ляжет новый принт — её подпись выделена. */
  activePiece: PrintPieceId
  focus: PatternFocus
  onSelect: (sel: { piece: PrintPieceId; id: string } | null) => void
  /** Нажали на пустое место детали — она становится текущей. */
  onActivatePiece: (piece: PrintPieceId) => void
  /** gesture — промежуточный шаг перетаскивания/масштаба/поворота; onCommit — жест закончен (один шаг отмены). */
  dispatch: (a: DesignAction, opts?: { gesture?: boolean }) => void
  onCommit: () => void
  /** Подпись зоны на выкройке: короткая (название) или полная (с максимальным размером). */
  zoneLabel: (zone: PrintZone, full: boolean) => string
  pieceName: (id: PrintPieceId) => string
}

type Tagged = FabricObject & { printId?: string; piece?: PrintPieceId; guide?: boolean }
type Rect = { x: number; y: number; w: number; h: number }

const ACCENT = '#2f6fed'
const DANGER = '#c0392b'
const GUIDE = '#9a9a94'
/** Цвет из темы страницы (подписи деталей светлые на тёмной теме). */
const cssColor = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
/** Радиус «магнита» к центру и верху зоны, в пикселях экрана. */
const SNAP_PX = 10
/** Поля при «вписать»: по краям и снизу (там панель масштаба), px. */
const PAD_PX = 16
const PAD_BOTTOM_PX = 72
/** Натуральный размер на экране: 96 точек на дюйм. */
const PX_PER_MM = 96 / 25.4
const ZOOM_MIN = 0.05
const ZOOM_MAX = PX_PER_MM * 8
const ZOOM_STEP = 1.25

/**
 * Лист выкройки: все детали изделия на одном холсте, принт можно перетащить с детали на деталь.
 * Холст Fabric работает в миллиметрах листа: масштаб и сдвиг задаёт viewportTransform.
 * Координаты принта хранятся в мм своей детали; на листе к ним добавляется место детали.
 * Источник правды — состояние React (design); Fabric только показывает и сообщает об изменениях.
 */
export function PatternEditor(props: Props) {
  const { design, garmentId, fabricColor, selectedId, activePiece, focus } = props
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<Canvas | null>(null)
  const outlinesRef = useRef<Polygon[]>([])
  const guidesRef = useRef<FabricObject[]>([])
  const layoutRef = useRef(patternLayout())
  /** Что держим в кадре при изменении размера окна; null — масштаб выбран вручную. */
  const targetRef = useRef<PrintPieceId | 'all' | null>(focus.target)
  const frameRef = useRef<(target: PrintPieceId | 'all', animate?: boolean) => void>(() => {})
  /** «Все детали» нажата: вид до неё, чтобы вернуться. Сдвиг или масштаб рукой — забываем. */
  const backRef = useRef<{ vpt: number[]; target: PrintPieceId | 'all' | null } | null>(null)
  const [overview, setOverview] = useState<'piece' | 'view' | null>(null)
  const toggleRef = useRef<() => void>(() => {})
  const zoomRef = useRef<(k: number) => void>(() => {})
  /** Идёт масштабирование мышью/пальцем — картинку с эффектом пересчитаем, когда отпустят. */
  const scalingRef = useRef(false)
  const [zoom, setZoom] = useState(1)
  const [showZones, setShowZones] = useState(true)
  const cb = useRef({ ...props, showZones })
  cb.current = { ...props, showZones }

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
      defaultCursor: 'grab',
    })
    // Shift в Fabric по умолчанию добавляет объект к выделению — у нас всегда один принт, Shift нужен для других жестов.
    ;(canvas as unknown as { selectionKey: null }).selectionKey = null
    canvasRef.current = canvas

    const box = (id: PrintPieceId) => layoutRef.current.boxes.get(id)!
    const viewChanged = () => {
      setZoom(canvas.getZoom())
      canvas.requestRenderAll()
    }
    /** Плавный перелёт вида (как переходы в Invoices: 320 мс, без перелёта за цель). */
    let flight = 0
    const setView = (z: number, tx: number, ty: number, animate = false) => {
      cancelAnimationFrame(flight)
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!animate || reduce) {
        canvas.setViewportTransform([z, 0, 0, z, tx, ty])
        viewChanged()
        return
      }
      const [z0, , , , x0, y0] = canvas.viewportTransform
      const t0 = performance.now()
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / 320)
        const e = 1 - Math.pow(1 - k, 3)
        canvas.setViewportTransform([z0 + (z - z0) * e, 0, 0, z0 + (z - z0) * e, x0 + (tx - x0) * e, y0 + (ty - y0) * e])
        viewChanged()
        if (k < 1) flight = requestAnimationFrame(step)
      }
      flight = requestAnimationFrame(step)
    }
    /** Вид поменяли рукой — кнопка «Все детали» больше не помнит, куда возвращаться. */
    const forgetBack = () => {
      cancelAnimationFrame(flight)
      if (!backRef.current) return
      backRef.current = null
      setOverview(null)
    }
    /** Показать прямоугольник листа целиком. */
    const frameRect = (r: Rect, animate = false) => {
      const w = canvas.getWidth()
      const h = canvas.getHeight()
      if (w < 1 || h < 1) return
      const z = Math.min(ZOOM_MAX, (w - 2 * PAD_PX) / r.w, (h - PAD_PX - PAD_BOTTOM_PX) / r.h)
      setView(z, (w - r.w * z) / 2 - r.x * z, PAD_PX + (h - PAD_PX - PAD_BOTTOM_PX - r.h * z) / 2 - r.y * z, animate)
    }
    const frame = (target: PrintPieceId | 'all', animate = false) => {
      const L = layoutRef.current
      const b = target === 'all' ? null : L.boxes.get(target)
      targetRef.current = b ? target : 'all'
      frameRect(b ? { x: b.x, y: b.y, w: b.w, h: b.h + LABEL_SPACE_MM } : { x: 0, y: 0, w: L.width, h: L.height }, animate)
    }
    frameRef.current = (target, animate) => {
      forgetBack()
      frame(target, animate)
    }
    /** «Все детали» — туда и обратно: второй раз возвращает деталь (по центру) или прежний вид. */
    toggleRef.current = () => {
      const back = backRef.current
      if (back) {
        backRef.current = null
        setOverview(null)
        if (back.target && back.target !== 'all' && layoutRef.current.boxes.has(back.target)) frame(back.target, true)
        else {
          targetRef.current = back.target
          setView(back.vpt[0], back.vpt[4], back.vpt[5], true)
        }
        return
      }
      backRef.current = { vpt: [...canvas.viewportTransform], target: targetRef.current }
      setOverview(targetRef.current && targetRef.current !== 'all' ? 'piece' : 'view')
      frame('all', true)
    }
    const zoomAt = (z: number, x: number, y: number) => {
      forgetBack()
      canvas.zoomToPoint(new Point(x, y), Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)))
      targetRef.current = null
      viewChanged()
    }
    zoomRef.current = (k) => zoomAt(canvas.getZoom() * k, canvas.getWidth() / 2, canvas.getHeight() / 2)

    const resize = () => {
      const { width, height } = host.getBoundingClientRect()
      if (width < 1 || height < 1) return
      canvas.setDimensions({ width, height })
      if (targetRef.current) frame(targetRef.current)
      else canvas.requestRenderAll()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(host)

    /** Деталь под точкой листа (по контуру). */
    const pieceAt = (x: number, y: number): PrintPieceId | null => {
      for (const b of layoutRef.current.boxes.values()) {
        if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) continue
        if (insidePolygon(x - b.x, y - b.y, pieceById(b.id).outline)) return b.id
      }
      return null
    }

    /** Принт по объекту на холсте — в мм детали `on` (по умолчанию своей). */
    const candidate = (obj: Tagged, on = obj.piece): PrintItem | null => {
      if (!obj.piece || !on) return null
      const it = cb.current.design[obj.piece].find((i) => i.id === obj.printId)
      if (!it) return null
      const img = obj as unknown as FabricImage
      const b = box(on)
      return {
        ...it,
        cx: obj.left - b.x,
        cy: obj.top - b.y,
        widthMm: img.width * obj.scaleX,
        heightMm: img.height * obj.scaleY,
        angle: normAngle(obj.angle),
      }
    }

    // Привязка: центр принта — к центральной линии зоны, верхний край — к верху зоны (той детали, над которой принт).
    const snap = (obj: Tagged, axes = { x: true, y: true }) => {
      const on = pieceAt(obj.left, obj.top) ?? obj.piece
      const probe = on && candidate(obj, on)
      const zone = probe && zoneById(pickZone(on, probe))
      if (!on || !probe || !zone) return
      const b = box(on)
      const r = zoneRect(zone)
      const thr = SNAP_PX / canvas.getZoom()
      const { halfH } = rotatedHalfSize(probe)
      if (axes.x && Math.abs(obj.left - b.x - r.cx) < thr) obj.set({ left: b.x + r.cx })
      if (axes.y && Math.abs(obj.top - b.y - halfH - r.y) < thr) obj.set({ top: b.y + r.y + halfH })
      obj.setCoords()
    }

    const report = (obj: Tagged | undefined, gesture = true) => {
      if (!obj?.printId || !obj.piece) return
      const next = candidate(obj)
      if (!next) return
      const { id: _id, imageId: _img, ...patch } = next
      cb.current.dispatch(
        { type: 'update', piece: obj.piece, id: obj.printId, patch: { ...patch, zoneId: pickZone(obj.piece, next) } },
        { gesture },
      )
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
      const obj = e.target as Tagged
      const to = pieceAt(obj.left, obj.top)
      // Отпустили над другой деталью — принт переходит на неё
      if (obj.printId && obj.piece && to && to !== obj.piece) {
        const next = candidate(obj, to)
        if (next) {
          const { id: _id, imageId: _img, ...patch } = next
          const from = obj.piece
          cb.current.dispatch(
            { type: 'transfer', from, to, id: obj.printId, patch: { ...patch, zoneId: pickZone(to, next) } },
            { gesture: true },
          )
          obj.piece = to
          cb.current.onCommit()
          cb.current.onSelect({ piece: to, id: obj.printId })
          return
        }
      }
      onTransform(e)
      cb.current.onCommit()
    })

    // Поверх листа: зоны печати (рамка, подпись, красная — если принт вылез) и подписи деталей.
    canvas.on('after:render', ({ ctx }) => {
      // Fabric шлёт это событие и для верхнего слоя (рамка выделения, наведение). Тот слой при масштабе и сдвиге
      // не очищается — нарисованные на нём зоны оставались бы старой копией. Рисуем только на основном слое.
      if (ctx !== canvas.getContext()) return
      const { design: d, selectedId: sel, zoneLabel: label, showZones: zonesOn, activePiece: act, pieceName } = cb.current
      const vpt = canvas.viewportTransform
      const r = canvas.getRetinaScaling()
      const sx = (x: number) => vpt[0] * x + vpt[4]
      const sy = (y: number) => vpt[3] * y + vpt[5]
      ctx.save()
      ctx.setTransform(r, 0, 0, r, 0, 0)
      ctx.font = '500 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
      ctx.textBaseline = 'bottom'
      const placed: { x: number; y: number; w: number; h: number }[] = []
      const TEXT = cssColor('--text', '#1c1c1a')
      const MUTED = cssColor('--text-muted', '#6b6b66')
      for (const b of layoutRef.current.boxes.values()) {
        const list = d[b.id]
        // Подпись детали под ней
        // На мелком масштабе — шрифт поменьше; не влезает и так — без подписи (название есть на вкладке)
        ctx.save()
        const room = (b.w + GAP_X_MM) * vpt[0] - 8
        const name = pieceName(b.id)
        for (const size of [14, 12, 10]) {
          ctx.font = `${b.id === act ? 600 : 500} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
          if (ctx.measureText(name).width > room) continue
          ctx.fillStyle = b.id === act ? TEXT : MUTED
          ctx.textAlign = 'center'
          ctx.textBaseline = 'top'
          ctx.fillText(name, Math.round(sx(b.x + b.w / 2)), Math.round(sy(b.y + b.h)) + 8)
          break
        }
        ctx.restore()
        if (!zonesOn) continue
        const selectedZone = list.find((i) => i.id === sel)?.zoneId ?? null
        // Сначала выделенная или проблемная зона — её подпись важнее; подписи, которые бы наложились, пропускаем.
        const isBad = (zone: PrintZone) => list.some((i) => !i.hidden && i.zoneId === zone.id && zoneOverflowMm(i, zone) > 0)
        const ordered = zonesForPiece(b.id)
          .map((zone) => ({ zone, bad: isBad(zone), active: zone.id === selectedZone }))
          .sort((p, q) => Number(q.bad || q.active) - Number(p.bad || p.active))
        for (const { zone, bad, active } of ordered) {
          const zr = zoneRect(zone)
          const x = sx(b.x + zr.x)
          const y = sy(b.y + zr.y)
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
          const tb = { x: Math.round(x), y: Math.round(y) - 18, w: ctx.measureText(text).width, h: 16 }
          // Подпись не шире зоны на мелком масштабе — не мусорим
          if (tb.w > w + 40) continue
          const overlaps = placed.some((q) => tb.x < q.x + q.w + 4 && q.x < tb.x + tb.w + 4 && tb.y < q.y + q.h && q.y < tb.y + tb.h)
          if (overlaps) continue
          placed.push(tb)
          ctx.fillStyle = color
          ctx.fillText(text, tb.x, Math.round(y) - 2)
        }
      }
      ctx.restore()
    })
    canvas.on('selection:created', (e) => select(e.selected[0] as Tagged))
    canvas.on('selection:updated', (e) => select(e.selected[0] as Tagged))
    canvas.on('selection:cleared', () => cb.current.onSelect(null))
    function select(o: Tagged | undefined) {
      cb.current.onSelect(o?.printId && o.piece ? { piece: o.piece, id: o.printId } : null)
    }

    // Пустое место: нажатие выбирает деталь и снимает выделение, перетаскивание двигает лист.
    let pan: { x: number; y: number } | null = null
    canvas.on('mouse:down', (e: TPointerEventInfo) => {
      if (e.target) return
      cb.current.onSelect(null)
      const p = pieceAt(e.scenePoint.x, e.scenePoint.y)
      if (p) cb.current.onActivatePiece(p)
      pan = clientPoint(e.e)
      canvas.setCursor('grabbing')
    })
    canvas.on('mouse:move', (e: TPointerEventInfo) => {
      if (!pan || pinch) return
      const p = clientPoint(e.e)
      if (p.x !== pan.x || p.y !== pan.y) forgetBack()
      canvas.relativePan(new Point(p.x - pan.x, p.y - pan.y))
      pan = p
      targetRef.current = null
      canvas.requestRenderAll()
    })
    canvas.on('mouse:up', () => {
      pan = null
    })

    // Колесо мыши (и щипок на тачпаде) — масштаб к курсору
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      const rect = host.getBoundingClientRect()
      zoomAt(canvas.getZoom() * Math.pow(0.998, dy), e.clientX - rect.left, e.clientY - rect.top)
    }
    host.addEventListener('wheel', onWheel, { passive: false })

    // Сменилась тема — подписи деталей перерисовать её цветом
    const repaint = () => canvas.requestRenderAll()
    window.addEventListener('themechange', repaint)

    // Два пальца — масштаб и сдвиг. Перехватываем до Fabric, чтобы принт под первым пальцем не ехал.
    let pinch: { d: number; mid: { x: number; y: number }; z: number; vpt: number[] } | null = null
    const touchInfo = (e: TouchEvent) => {
      const rect = host.getBoundingClientRect()
      const [a, b] = [e.touches[0], e.touches[1]]
      return {
        d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        mid: { x: (a.clientX + b.clientX) / 2 - rect.left, y: (a.clientY + b.clientY) / 2 - rect.top },
      }
    }
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length < 2) return
      e.stopPropagation()
      pan = null
      const i = touchInfo(e)
      pinch = { ...i, z: canvas.getZoom(), vpt: [...canvas.viewportTransform] }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length < 2) return
      e.stopPropagation()
      e.preventDefault()
      const i = touchInfo(e)
      const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinch.z * (i.d / pinch.d)))
      // точка листа под серединой пальцев в начале остаётся под серединой сейчас
      const wx = (pinch.mid.x - pinch.vpt[4]) / pinch.z
      const wy = (pinch.mid.y - pinch.vpt[5]) / pinch.z
      targetRef.current = null
      forgetBack()
      setView(z, i.mid.x - wx * z, i.mid.y - wy * z)
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (pinch && e.touches.length < 2) {
        pinch = null
        e.stopPropagation()
      }
    }
    host.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    host.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    host.addEventListener('touchend', onTouchEnd, { capture: true })
    host.addEventListener('touchcancel', onTouchEnd, { capture: true })

    return () => {
      ro.disconnect()
      host.removeEventListener('wheel', onWheel)
      window.removeEventListener('themechange', repaint)
      host.removeEventListener('touchstart', onTouchStart, { capture: true })
      host.removeEventListener('touchmove', onTouchMove, { capture: true })
      host.removeEventListener('touchend', onTouchEnd, { capture: true })
      host.removeEventListener('touchcancel', onTouchEnd, { capture: true })
      canvasRef.current = null
      outlinesRef.current = []
      guidesRef.current = []
      void canvas.dispose()
      host.replaceChildren()
    }
  }, [])

  // Смена изделия: раскладка листа, контуры деталей, центральные линии, опорные точки
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    for (const o of canvas.getObjects()) canvas.remove(o)
    layoutRef.current = patternLayout()
    outlinesRef.current = []
    guidesRef.current = []
    for (const b of layoutRef.current.boxes.values()) {
      const p = pieceById(b.id)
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
      outline.set({ left: b.x + minX, top: b.y + minY })
      const centre = new Line([b.x + ref.centreX, b.y, b.x + ref.centreX, b.y + p.heightMm], {
        stroke: GUIDE, strokeWidth: 1, strokeUniform: true, strokeDashArray: [6, 6],
        selectable: false, evented: false, objectCaching: false,
      })
      const mark = new Circle({
        left: b.x + ref.centreX, top: b.y + ref.topY, originX: 'center', originY: 'center', radius: 4,
        strokeUniform: true, fill: ACCENT, selectable: false, evented: false,
      })
      // Точка — в пикселях экрана, а не в мм
      mark.set({ radius: 1 }).set({ scaleX: 4, scaleY: 4 })
      for (const o of [outline, centre, mark] as Tagged[]) {
        o.guide = true
        canvas.add(o)
      }
      outlinesRef.current.push(outline)
      guidesRef.current.push(centre, mark)
    }
    frameRef.current(targetRef.current && targetRef.current !== 'all' && layoutRef.current.boxes.has(targetRef.current) ? targetRef.current : 'all')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- цвет обновляется отдельным эффектом
  }, [garmentId])

  useEffect(() => {
    for (const o of outlinesRef.current) o.set({ fill: fabricColor })
    canvasRef.current?.requestRenderAll()
  }, [fabricColor, garmentId])

  // Центральные линии и точки — вместе с зонами
  useEffect(() => {
    for (const o of guidesRef.current) o.set({ visible: showZones })
    canvasRef.current?.requestRenderAll()
  }, [showZones, garmentId])

  // Точка горловины — постоянного размера на экране
  useEffect(() => {
    for (const o of guidesRef.current) if (o instanceof Circle) o.set({ scaleX: 4 / zoom, scaleY: 4 / zoom })
  }, [zoom, garmentId])

  // Приблизить деталь или показать все
  useEffect(() => {
    frameRef.current(focus.target, true)
  }, [focus.seq]) // eslint-disable-line react-hooks/exhaustive-deps -- только по запросу

  // Принты: добавляем/удаляем объекты по списку id; положение берём из состояния,
  // только если объект сейчас не перетаскивают (чтобы не мешать Fabric).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const boxes = layoutRef.current.boxes
    const existing = new Map<string, FabricImage>()
    for (const o of canvas.getObjects() as Tagged[]) {
      if (o.printId) existing.set(o.printId, o as unknown as FabricImage)
    }
    const all: { piece: PrintPieceId; b: PieceBox; it: PrintItem }[] = []
    for (const piece of PRINT_PIECE_IDS) {
      const b = boxes.get(piece)
      if (b) for (const it of design[piece]) all.push({ piece, b, it })
    }
    const ids = new Set(all.map((a) => a.it.id))
    for (const [id, o] of existing) {
      if (!ids.has(id)) {
        canvas.remove(o)
        existing.delete(id)
      }
    }
    for (const { piece, b, it } of all) {
      let obj = existing.get(it.id)
      const img = getImage(it.imageId)
      if (!img) continue
      if (!obj) {
        obj = new FabricImage(img.element, {
          originX: 'center', originY: 'center',
          lockSkewingX: true, lockSkewingY: true, lockScalingFlip: true,
          borderColor: ACCENT, cornerColor: '#ffffff', cornerStrokeColor: ACCENT,
          transparentCorners: false, cornerSize: 12, touchCornerSize: 32, borderScaleFactor: 1.5,
          padding: 0, hoverCursor: 'move',
        })
        obj.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false })
        ;(obj as unknown as Tagged).printId = it.id
        canvas.add(obj)
        existing.set(it.id, obj)
      }
      ;(obj as unknown as Tagged).piece = piece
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
      const left = b.x + it.cx
      const top = b.y + it.cy
      const same =
        Math.abs(obj.left - left) < 1e-6 &&
        Math.abs(obj.top - top) < 1e-6 &&
        Math.abs(normAngle(obj.angle) - it.angle) < 1e-6 &&
        obj.flipX === !!it.flipX &&
        Math.abs(obj.width * obj.scaleX - it.widthMm) < 1e-6 &&
        Math.abs(obj.height * obj.scaleY - it.heightMm) < 1e-6
      if (!same) {
        obj.set({ left, top, angle: it.angle, flipX: !!it.flipX, scaleX: it.widthMm / obj.width, scaleY: it.heightMm / obj.height })
        obj.setCoords()
      }
      const color = isPrintOk(it) ? ACCENT : DANGER
      obj.set({ borderColor: color, cornerStrokeColor: color, visible: !it.hidden, evented: !it.hidden, selectable: !it.hidden })
    }
    // Порядок слоёв: последний в списке детали — сверху
    const objs = canvas.getObjects()
    const order = all.map((a) => existing.get(a.it.id)).filter((o): o is FabricImage => !!o)
    const pos = order.map((o) => objs.indexOf(o))
    if (pos.some((p, i) => i > 0 && p < pos[i - 1])) order.forEach((o) => canvas.bringObjectToFront(o))
    canvas.requestRenderAll()
  }, [design, garmentId])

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
  }, [selectedId, design])

  // Подпись текущей детали и зоны перерисовываются при смене выделения и детали
  useEffect(() => {
    canvasRef.current?.requestRenderAll()
  }, [activePiece, showZones])

  return (
    <div className="editor-stage">
      <div className="editor-canvas" ref={hostRef} data-tour="editor" />
      <div className="editor-zoom" role="toolbar" aria-label={t.zoomLabel}>
        <button type="button" className="icon-button only-wide" onClick={() => zoomRef.current(1 / ZOOM_STEP)} aria-label={t.zoomOut} title={t.zoomOut}>
          <span aria-hidden="true" className="icon-text">−</span>
        </button>
        <span className="zoom-value only-wide" aria-live="polite">{Math.round((zoom / PX_PER_MM) * 100)}%</span>
        <button type="button" className="icon-button only-wide" onClick={() => zoomRef.current(ZOOM_STEP)} aria-label={t.zoomIn} title={t.zoomIn}>
          <span aria-hidden="true" className="icon-text">+</span>
        </button>
        {/* На телефоне масштаб — пальцами, кнопок − + нет */}
        <span className="zoom-sep only-wide" aria-hidden="true" />
        <button type="button" className="zoom-text zoom-fit" aria-pressed={overview !== null || undefined} onClick={() => toggleRef.current()} title={t.zoomFitTitle}>
          {overview === 'piece' ? t.zoomBackPiece : overview === 'view' ? t.zoomBackView : t.zoomFit}
        </button>
        <span className="zoom-sep" aria-hidden="true" />
        <button type="button" className="zoom-text zoom-zones" aria-pressed={showZones} onClick={() => setShowZones((v) => !v)} title={t.zonesToggleTitle} aria-label={t.zonesToggle}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2.5" y="2.5" width="11" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />
          </svg>
          {/* на телефоне — только значок */}
          <span className="only-wide">{t.zonesToggle}</span>
        </button>
      </div>
    </div>
  )
}

function clientPoint(e: Event) {
  const te = e as TouchEvent
  const p = te.touches?.[0] ?? te.changedTouches?.[0] ?? (e as MouseEvent)
  return { x: p.clientX, y: p.clientY }
}

function normAngle(a: number) {
  let v = a % 360
  if (v > 180) v -= 360
  if (v <= -180) v += 360
  return v
}
