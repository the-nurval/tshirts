import { useEffect, useRef } from 'react'
import { Canvas, Circle, FabricImage, Line, Polygon, type FabricObject, type TPointerEventInfo } from 'fabric'
import { pieceById, pieceReference, type DesignAction, type PrintItem, type PrintPieceId } from '../editor/design'
import { getImage } from '../editor/images'

interface Props {
  piece: PrintPieceId
  items: PrintItem[]
  fabricColor: string
  selectedId: string | null
  onSelect: (id: string | null) => void
  dispatch: (a: DesignAction) => void
}

type Tagged = FabricObject & { printId?: string; guide?: boolean }

const PADDING_PX = 16
const ACCENT = '#2f6fed'

/**
 * Редактор одной детали. Холст Fabric работает прямо в миллиметрах: масштаб «пиксели на мм»
 * задаёт viewportTransform, поэтому координаты объектов — это сразу мм детали.
 * Источник правды — состояние React (design); Fabric только показывает и сообщает об изменениях.
 */
export function PatternEditor({ piece, items, fabricColor, selectedId, onSelect, dispatch }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<Canvas | null>(null)
  const outlineRef = useRef<Polygon | null>(null)
  const cb = useRef({ onSelect, dispatch, piece })
  cb.current = { onSelect, dispatch, piece }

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

    const report = (obj: Tagged | undefined) => {
      if (!obj?.printId) return
      const img = obj as unknown as FabricImage
      dispatch_update(obj.printId, {
        cx: obj.left,
        cy: obj.top,
        widthMm: img.width * obj.scaleX,
        heightMm: img.height * obj.scaleY,
        angle: normAngle(obj.angle),
      })
    }
    const dispatch_update = (id: string, patch: Partial<PrintItem>) =>
      cb.current.dispatch({ type: 'update', piece: cb.current.piece, id, patch })

    const onTransform = (e: { target: FabricObject }) => report(e.target as Tagged)
    canvas.on('object:moving', onTransform)
    canvas.on('object:scaling', onTransform)
    canvas.on('object:rotating', onTransform)
    canvas.on('object:modified', onTransform)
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
        fill: fabricColor, stroke: '#9a9a94', strokeWidth: 1, strokeUniform: true,
        selectable: false, evented: false, objectCaching: false,
      },
    )
    // Polygon сам сдвигает точки к своему габариту — возвращаем на место
    const minX = Math.min(...p.outline.map((q) => q[0]))
    const minY = Math.min(...p.outline.map((q) => q[1]))
    outline.set({ left: minX, top: minY })
    const centre = new Line([ref.centreX, 0, ref.centreX, p.heightMm], {
      stroke: '#9a9a94', strokeWidth: 1, strokeUniform: true, strokeDashArray: [6, 6],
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
  }, [piece])

  useEffect(() => {
    outlineRef.current?.set({ fill: fabricColor })
    canvasRef.current?.requestRenderAll()
  }, [fabricColor, piece])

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
      // Во время перетаскивания состояние и так взято из этого объекта — значения совпадут, и мы его не трогаем.
      const same =
        Math.abs(obj.left - it.cx) < 1e-6 &&
        Math.abs(obj.top - it.cy) < 1e-6 &&
        Math.abs(normAngle(obj.angle) - it.angle) < 1e-6 &&
        Math.abs(obj.width * obj.scaleX - it.widthMm) < 1e-6 &&
        Math.abs(obj.height * obj.scaleY - it.heightMm) < 1e-6
      if (!same) {
        obj.set({ left: it.cx, top: it.cy, angle: it.angle, scaleX: it.widthMm / obj.width, scaleY: it.heightMm / obj.height })
        obj.setCoords()
      }
    }
    canvas.requestRenderAll()
  }, [items, piece])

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

  return <div className="editor-canvas" ref={hostRef} />
}

function normAngle(a: number) {
  let v = a % 360
  if (v > 180) v -= 360
  if (v <= -180) v += 360
  return v
}
