import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Viewer3D } from './components/Viewer3D'
import { FabricColorControl } from './components/FabricColorControl'
import { PatternEditor } from './components/PatternEditor'
import { PieceTabs } from './components/PieceTabs'
import { PrintPanel } from './components/PrintPanel'
import { ExportPanel } from './components/ExportPanel'
import {
  designReducer,
  emptyDesign,
  newId,
  pieceById,
  pieceReference,
  type Design,
  type PrintItem,
  type PrintPieceId,
} from './editor/design'
import { loadPrintImage } from './editor/images'
import type { PrintEffect } from './editor/effects'
import { defaultZone, isPrintOk, placeInZone, zoneById } from './editor/zones'
import { fmt, useT } from './i18n'
import { updatePrintTextures } from './editor/printTextures'


export function App() {
  const t = useT()
  const [fabricColor, setFabricColor] = useState('#ffffff')
  const [design, dispatch] = useReducer(designReducer, emptyDesign)
  const [piece, setPiece] = useState<PrintPieceId>('front')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const prevDesign = useRef<Design | null>(null)
  useEffect(() => {
    updatePrintTextures(design, prevDesign.current)
    prevDesign.current = design
  }, [design])

  const selected = design[piece].find((it) => it.id === selectedId) ?? null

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

  const setEffect = (effect: PrintEffect | null) => {
    if (selected) dispatch({ type: 'update', piece, id: selected.id, patch: { effect } })
  }

  const zoneLabel = (zone: { nameKey: keyof typeof t; widthMm: number; heightMm: number }, full: boolean) =>
    full ? fmt(t.zoneLabel, { name: t[zone.nameKey], w: zone.widthMm, h: zone.heightMm }) : t[zone.nameKey]

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    dispatch({ type: 'remove', piece, id: selectedId })
    setSelectedId(null)
  }, [piece, selectedId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, [contenteditable]')) return
      if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleteSelected])

  const counts = Object.fromEntries(Object.entries(design).map(([k, v]) => [k, v.length])) as Record<PrintPieceId, number>
  const problems = Object.fromEntries(
    Object.entries(design).map(([k, v]) => [k, v.some((it) => !isPrintOk(it))]),
  ) as Record<PrintPieceId, boolean>

  return (
    <div className="app">
      <aside className="panel">
        <h1 className="app-title">{t.appTitle}</h1>
        <PrintPanel piece={piece} selected={selected} onUpload={upload} onDelete={deleteSelected} onZone={moveToZone} onEffect={setEffect} fabricColor={fabricColor} />
        <section className="card">
          <h2 className="card-title">{t.fabricSection}</h2>
          <FabricColorControl value={fabricColor} onChange={setFabricColor} />
        </section>
        <ExportPanel design={design} />
      </aside>
      <section className="editor" aria-label={t.editorLabel}>
        <PieceTabs value={piece} onChange={changePiece} counts={counts} problems={problems} />
        <PatternEditor
          piece={piece}
          items={design[piece]}
          fabricColor={fabricColor}
          selectedId={selectedId}
          onSelect={setSelectedId}
          dispatch={dispatch}
          zoneLabel={zoneLabel}
        />
        <div className="editor-hint">{t.editorHint}</div>
      </section>
      <main className="stage">
        <Viewer3D color={fabricColor} />
      </main>
    </div>
  )
}
