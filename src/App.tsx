import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Viewer3D } from './components/Viewer3D'
import { FabricColorControl } from './components/FabricColorControl'
import { PatternEditor } from './components/PatternEditor'
import { PieceTabs } from './components/PieceTabs'
import { PrintPanel } from './components/PrintPanel'
import { ExportPanel } from './components/ExportPanel'
import { GarmentPicker } from './components/GarmentPicker'
import { EditorToolbar } from './components/EditorToolbar'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import {
  DEFAULT_GARMENT_ID,
  activeGarment,
  garmentEntry,
  garmentId as makeGarmentId,
  loadGarment,
  setActiveGarment,
  type GarmentKind,
  type GarmentProduct,
  type GarmentSize,
} from './config/garment'
import { moveDesignToGarment, scaleDesign } from './editor/garmentSwitch'
import {
  emptyDesign,
  newId,
  pieceById,
  pieceReference,
  type Design,
  type DesignAction,
  type PrintItem,
  type PrintPieceId,
} from './editor/design'
import { historyReducer, initHistory } from './editor/history'
import { loadPrefs, savePrefs } from './editor/prefs'
import { loadPrintImage } from './editor/images'
import type { PrintEffect } from './editor/effects'
import { defaultZone, isPrintOk, pickZone, placeInZone, zoneById } from './editor/zones'
import { fmt, useT } from './i18n'
import { fitTexturesToGarment, updatePrintTextures } from './editor/printTextures'

/** Сдвиг копии при дублировании и вставке на ту же деталь, мм. */
const COPY_OFFSET_MM = 10
/** Сдвиг стрелками: обычный и с Shift, мм. */
const NUDGE_MM = 1
const NUDGE_BIG_MM = 10

const savedPrefs = loadPrefs()

export function App() {
  const t = useT()
  const [fabricColor, setFabricColor] = useState(savedPrefs.fabricColor ?? '#ffffff')
  const [history, historyDispatch] = useReducer(historyReducer, emptyDesign, initHistory)
  const design = history.present
  const [piece, setPiece] = useState<PrintPieceId>('front')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [garmentId, setGarmentId] = useState(DEFAULT_GARMENT_ID)
  const [garmentLoading, setGarmentLoading] = useState(false)
  /** С какой футболки перенесены принты — пока показываем кнопку «Масштабировать принт» */
  const [scaleFrom, setScaleFrom] = useState<string | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  /** Скопированный принт (Ctrl+C) и деталь, с которой его взяли. */
  const clipboard = useRef<{ piece: PrintPieceId; item: PrintItem } | null>(null)

  const dispatch = useCallback(
    (action: DesignAction, opts?: { gesture?: boolean; coalesce?: string }) =>
      historyDispatch({ type: 'do', action, gesture: opts?.gesture, coalesce: opts?.coalesce, at: performance.now() }),
    [],
  )
  const commit = useCallback(() => historyDispatch({ type: 'commit' }), [])
  const undo = useCallback(() => historyDispatch({ type: 'undo' }), [])
  const redo = useCallback(() => historyDispatch({ type: 'redo' }), [])
  const canUndo = history.past.length > 0 || history.gestureStart !== null
  const canRedo = history.future.length > 0

  const prevDesign = useRef<Design | null>(null)
  useEffect(() => {
    updatePrintTextures(design, prevDesign.current)
    prevDesign.current = design
  }, [design])

  const hasPrints = Object.values(design).some((list) => list.length > 0)

  const changeGarment = async (product: GarmentProduct, kind: GarmentKind, size: GarmentSize) => {
    const id = makeGarmentId(product, kind, size)
    if (id === garmentId) return
    setGarmentLoading(true)
    try {
      const from = activeGarment()
      const to = await loadGarment(id)
      setActiveGarment(to)
      fitTexturesToGarment()
      // Холсты текстур пересозданы — рисуем всё заново, а не только изменения.
      prevDesign.current = null
      // Смена футболки шагом отмены не считается: переносим на новую футболку и всю историю.
      historyDispatch({ type: 'map', fn: (d) => moveDesignToGarment(d, from, to) })
      setGarmentId(id)
      const origin = scaleFrom ?? garmentId
      setScaleFrom(hasPrints && origin !== id ? origin : null)
    } finally {
      setGarmentLoading(false)
    }
  }

  // Запоминаем футболку и цвет ткани; при заходе открываем ту же футболку
  useEffect(() => savePrefs({ garmentId, fabricColor }), [garmentId, fabricColor])
  useEffect(() => {
    const id = savedPrefs.garmentId
    if (id && id !== DEFAULT_GARMENT_ID) {
      const g = garmentEntry(id)
      void changeGarment(g.product, g.kind, g.size)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только при первом запуске
  }, [])

  const scalePrints = () => {
    if (!scaleFrom) return
    const a = garmentEntry(scaleFrom)
    const b = garmentEntry(garmentId)
    dispatch({
      type: 'replace',
      design: scaleDesign(design, activeGarment(), b.chestHalf / a.chestHalf, b.sleeveBicepHalf / a.sleeveBicepHalf),
    })
    setScaleFrom(null)
  }

  const selected = design[piece].find((it) => it.id === selectedId) ?? null

  // После отмены выделенного принта может не стать — снимаем выделение.
  useEffect(() => {
    if (selectedId && !design[piece].some((it) => it.id === selectedId)) setSelectedId(null)
  }, [design, piece, selectedId])

  const changePiece = (id: PrintPieceId) => {
    setSelectedId(null)
    setPiece(id)
  }

  const upload = async (file: File) => {
    const img = await loadPrintImage(file, newId('img'))
    // Новый принт сразу встаёт в основную зону детали (по центру, к верху зоны) и уменьшается, если не влезает.
    const zone = defaultZone(piece)
    const base = { widthMm: img.defaultWidthMm, heightMm: img.defaultHeightMm, angle: 0 }
    const p = pieceById(piece)
    const ref = pieceReference(p)
    const item: PrintItem = {
      id: newId('print'),
      imageId: img.id,
      cx: ref.centreX,
      cy: p.heightMm / 2,
      zoneId: null,
      effect: null,
      ...base,
      ...(zone ? placeInZone(base, zone) : {}),
    }
    dispatch({ type: 'add', piece, item })
    setSelectedId(item.id)
  }

  const moveToZone = (zoneId: string) => {
    const zone = zoneById(zoneId)
    if (!selected || !zone) return
    dispatch({ type: 'update', piece, id: selected.id, patch: placeInZone(selected, zone) })
  }

  /** Правка из полей ввода: зона пересчитывается по новому положению */
  const patchSelected = (patch: Partial<PrintItem>, coalesce?: string) => {
    if (!selected) return
    const next = { ...selected, ...patch }
    dispatch({ type: 'update', piece, id: selected.id, patch: { ...patch, zoneId: pickZone(piece, next) } }, { coalesce })
  }

  const setEffect = (effect: PrintEffect | null) => {
    // Движение ползунка — один шаг отмены
    if (selected) dispatch({ type: 'update', piece, id: selected.id, patch: { effect } }, { coalesce: `effect:${selected.id}` })
  }

  const zoneLabel = (zone: { nameKey: keyof typeof t; widthMm: number; heightMm: number }, full: boolean) =>
    full ? fmt(t.zoneLabel, { name: t[zone.nameKey], w: zone.widthMm, h: zone.heightMm }) : t[zone.nameKey]

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    dispatch({ type: 'remove', piece, id: selectedId })
    setSelectedId(null)
  }, [dispatch, piece, selectedId])

  /** Добавить копию принта на текущую деталь и выделить её. */
  const addCopy = useCallback(
    (src: PrintItem, from: PrintPieceId) => {
      let cx = src.cx + COPY_OFFSET_MM
      let cy = src.cy + COPY_OFFSET_MM
      if (from !== piece) {
        // На другую деталь — с теми же отступами от горловины (верха рукава) и от центра.
        const a = pieceReference(pieceById(from))
        const b = pieceReference(pieceById(piece))
        cx = b.centreX + (src.cx - a.centreX)
        cy = b.topY + (src.cy - a.topY)
      }
      const item: PrintItem = { ...src, id: newId('print'), cx, cy, zoneId: null }
      item.zoneId = pickZone(piece, item)
      dispatch({ type: 'add', piece, item })
      setSelectedId(item.id)
      return item
    },
    [dispatch, piece],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable]')) return
      const mod = e.ctrlKey || e.metaKey
      // Буквы — по физической клавише, чтобы работало и в русской раскладке.
      if (mod && e.code === 'KeyZ') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.code === 'KeyY') {
        e.preventDefault()
        redo()
        return
      }
      if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
        return
      }
      if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false)
        else setSelectedId(null)
        return
      }
      const list = design[piece]
      // Tab — перебор принтов, только когда фокус не на кнопках (иначе Tab нужен для навигации).
      if (e.key === 'Tab' && !mod && (el === document.body || el.closest('.editor-canvas')) && list.length > 0) {
        e.preventDefault()
        const i = list.findIndex((it) => it.id === selectedId)
        const next = i < 0 ? (e.shiftKey ? list.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + list.length) % list.length
        setSelectedId(list[next].id)
        return
      }
      if (mod && e.code === 'KeyV' && clipboard.current) {
        e.preventDefault()
        const pasted = addCopy(clipboard.current.item, clipboard.current.piece)
        // Повторная вставка на ту же деталь — каждая следующая копия сдвинута от предыдущей.
        clipboard.current = { piece, item: pasted }
        return
      }
      const sel = list.find((it) => it.id === selectedId)
      if (!sel) return
      if (mod && e.code === 'KeyC') {
        if (window.getSelection()?.toString()) return
        e.preventDefault()
        clipboard.current = { piece, item: sel }
        return
      }
      if (mod && e.code === 'KeyD') {
        e.preventDefault()
        addCopy(sel, piece)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteSelected()
        return
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
      const dir = arrows[e.key]
      if (dir && !mod) {
        e.preventDefault()
        const step = e.shiftKey ? NUDGE_BIG_MM : NUDGE_MM
        const moved = { ...sel, cx: sel.cx + dir[0] * step, cy: sel.cy + dir[1] * step }
        dispatch(
          { type: 'update', piece, id: sel.id, patch: { cx: moved.cx, cy: moved.cy, zoneId: pickZone(piece, moved) } },
          { coalesce: `nudge:${sel.id}` },
        )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [addCopy, deleteSelected, design, dispatch, piece, redo, selectedId, shortcutsOpen, undo])

  const counts = Object.fromEntries(Object.entries(design).map(([k, v]) => [k, v.length])) as Record<PrintPieceId, number>
  const problems = Object.fromEntries(
    Object.entries(design).map(([k, v]) => [k, v.some((it) => !isPrintOk(it))]),
  ) as Record<PrintPieceId, boolean>

  return (
    <div className="app">
      <aside className="panel">
        <h1 className="app-title">{t.appTitle}</h1>
        <GarmentPicker
          currentId={garmentId}
          loading={garmentLoading}
          scaleFrom={hasPrints ? scaleFrom : null}
          onChange={changeGarment}
          onScale={scalePrints}
          onDismissScale={() => setScaleFrom(null)}
        />
        <PrintPanel piece={piece} selected={selected} onUpload={upload} onDelete={deleteSelected} onZone={moveToZone} onEffect={setEffect} onPatch={patchSelected} fabricColor={fabricColor} />
        <section className="card">
          <h2 className="card-title">{t.fabricSection}</h2>
          <FabricColorControl value={fabricColor} onChange={setFabricColor} />
        </section>
        <ExportPanel design={design} fabricColor={fabricColor} />
      </aside>
      <section className="editor" aria-label={t.editorLabel}>
        <PieceTabs value={piece} onChange={changePiece} counts={counts} problems={problems} />
        <div className="editor-body">
          <PatternEditor
            piece={piece}
            garmentId={garmentId}
            items={design[piece]}
            fabricColor={fabricColor}
            selectedId={selectedId}
            onSelect={setSelectedId}
            dispatch={dispatch}
            onCommit={commit}
            zoneLabel={zoneLabel}
          />
          <EditorToolbar
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onShortcuts={() => setShortcutsOpen(true)}
          />
        </div>
        <div className="editor-hint">
          {t.editorHint}
          <span className="only-keyboard">{t.editorHintKeys}</span>
        </div>
      </section>
      <main className="stage">
        <Viewer3D
          color={fabricColor}
          garmentId={garmentId}
          design={design}
          drag={{
            onPick: (p, id) => {
              setPiece(p)
              setSelectedId(id)
            },
            onMove: (p, id, cx, cy) => {
              const it = design[p].find((i) => i.id === id)
              if (!it) return
              dispatch({ type: 'update', piece: p, id, patch: { cx, cy, zoneId: pickZone(p, { ...it, cx, cy }) } }, { gesture: true })
            },
            onEnd: commit,
          }}
        />
      </main>
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}
