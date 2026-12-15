import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { PRINT_PIECE_IDS, pieceById, type Design, type PrintItem, type PrintPieceId } from '../editor/design'

export interface PrintDragHandlers {
  /** Нажали на принт на 3D */
  onPick: (piece: PrintPieceId, id: string) => void
  /** Новый центр принта, мм детали (промежуточный шаг жеста) */
  onMove: (piece: PrintPieceId, id: string, cx: number, cy: number) => void
  /** Отпустили — жест закончен */
  onEnd: () => void
  /** Мышь над принтом (или тянет его): какой принт и где курсор; null — курсор ушёл с принта */
  onHover?: (h: PrintHover | null) => void
}

export interface PrintHover {
  piece: PrintPieceId
  id: string
  clientX: number
  clientY: number
}

/** Точка детали в мм лежит внутри принта (с учётом поворота)? */
function hitsPrint(it: PrintItem, x: number, y: number) {
  const a = (-it.angle * Math.PI) / 180
  const dx = x - it.cx
  const dy = y - it.cy
  const lx = dx * Math.cos(a) - dy * Math.sin(a)
  const ly = dx * Math.sin(a) + dy * Math.cos(a)
  return Math.abs(lx) <= it.widthMm / 2 && Math.abs(ly) <= it.heightMm / 2
}

/**
 * Перетаскивание принта прямо на 3D-модели. Луч из курсора попадает в ткань; UV точки — это положение
 * на выкройке (u, v = x/ширина, y/высота детали), поэтому сдвиг по поверхности сразу переводится в мм.
 * На рукаве движение влево-вправо — это движение по кругу вокруг руки.
 * Нажатие мимо принта не перехватываем — модель вращается как обычно.
 */
export function PrintDrag3D({ design, handlers }: { design: Design; handlers: PrintDragHandlers }) {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  const latest = useRef({ design, handlers, camera })
  latest.current = { design, handlers, camera }

  useEffect(() => {
    const el = gl.domElement
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const normal = new THREE.Vector3()

    const meshes = (only?: PrintPieceId) => {
      const out: THREE.Mesh[] = []
      scene.getObjectByName('tshirt')?.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        const name = (m.material as THREE.Material).name as PrintPieceId
        if (PRINT_PIECE_IDS.includes(name) && (!only || name === only)) out.push(m)
      })
      return out
    }

    /** Точка на лицевой стороне ткани под курсором: деталь и координаты в мм. */
    const probe = (e: PointerEvent, only?: PrintPieceId) => {
      const r = el.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      raycaster.setFromCamera(ndc, latest.current.camera)
      for (const hit of raycaster.intersectObjects(meshes(only), false)) {
        if (!hit.uv || !hit.face) continue
        // Изнанка (видна через горловину) — не лицевая сторона, принта там нет
        normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld)
        if (normal.dot(raycaster.ray.direction) > 0) continue
        const piece = ((hit.object as THREE.Mesh).material as THREE.Material).name as PrintPieceId
        const p = pieceById(piece)
        return { piece, x: hit.uv.x * p.widthMm, y: hit.uv.y * p.heightMm }
      }
      return null
    }

    const printAt = (e: PointerEvent) => {
      const at = probe(e)
      if (!at) return null
      const list = latest.current.design[at.piece]
      // Сверху — последний в списке
      for (let i = list.length - 1; i >= 0; i--) if (!list[i].hidden && hitsPrint(list[i], at.x, at.y)) return { ...at, item: list[i] }
      return null
    }

    let drag: { pointerId: number; piece: PrintPieceId; id: string; grabX: number; grabY: number } | null = null

    const onDown = (e: PointerEvent) => {
      if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return
      const hit = printAt(e)
      if (!hit) return
      // Наш жест: вращение модели (OrbitControls) не начинается
      e.stopImmediatePropagation()
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      drag = { pointerId: e.pointerId, piece: hit.piece, id: hit.item.id, grabX: hit.x - hit.item.cx, grabY: hit.y - hit.item.cy }
      el.style.cursor = 'grabbing'
      latest.current.handlers.onPick(hit.piece, hit.item.id)
    }

    const hover = (h: PrintHover | null) => latest.current.handlers.onHover?.(h)

    const onMove = (e: PointerEvent) => {
      if (!drag) {
        // Подсветка только мышью: у пальца нет наведения
        if (e.pointerType !== 'mouse') return
        const hit = e.buttons === 0 ? printAt(e) : null
        if (e.buttons === 0) el.style.cursor = hit ? 'grab' : ''
        hover(hit ? { piece: hit.piece, id: hit.item.id, clientX: e.clientX, clientY: e.clientY } : null)
        return
      }
      if (e.pointerId !== drag.pointerId) return
      e.stopImmediatePropagation()
      if (e.pointerType === 'mouse') hover({ piece: drag.piece, id: drag.id, clientX: e.clientX, clientY: e.clientY })
      // Только по своей детали: за край (шов) принт не уходит, остаётся у края
      const at = probe(e, drag.piece)
      if (at) latest.current.handlers.onMove(drag.piece, drag.id, at.x - drag.grabX, at.y - drag.grabY)
    }

    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return
      e.stopImmediatePropagation()
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      drag = null
      const hit = e.pointerType === 'mouse' ? printAt(e) : null
      el.style.cursor = hit ? 'grab' : ''
      hover(hit ? { piece: hit.piece, id: hit.item.id, clientX: e.clientX, clientY: e.clientY } : null)
      latest.current.handlers.onEnd()
    }

    const onLeave = () => {
      if (!drag) hover(null)
    }

    // Фаза перехвата: срабатываем раньше OrbitControls, которые слушают тот же холст
    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('pointercancel', onUp, true)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      el.removeEventListener('pointerleave', onLeave)
      hover(null)
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('pointercancel', onUp, true)
      el.style.cursor = ''
    }
  }, [gl, scene])

  return null
}
