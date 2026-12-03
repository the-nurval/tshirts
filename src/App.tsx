import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Viewer3D } from './components/Viewer3D'
import { FabricColorControl } from './components/FabricColorControl'
import { PatternEditor } from './components/PatternEditor'
import { PieceTabs } from './components/PieceTabs'
import { PrintPanel } from './components/PrintPanel'
import { useT } from './i18n'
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
import { updatePrintTextures } from './editor/printTextures'

/** Куда ставим новый принт: на груди/спине — 80 мм ниже горловины, на рукаве — по центру. */
const NEW_PRINT_GAP_FROM_NECK_MM = 80
const NEW_PRINT_MAX_SHARE = { torso: { w: 0.5, h: 0.5 }, sleeve: { w: 0.3, h: 0.6 } }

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
    const p = pieceById(piece)
    const ref = pieceReference(p)
    const share = ref.kind === 'neck' ? NEW_PRINT_MAX_SHARE.torso : NEW_PRINT_MAX_SHARE.sleeve
    const k = Math.min(1, (p.widthMm * share.w) / img.defaultWidthMm, (p.heightMm * share.h) / img.defaultHeightMm)
    const w = img.defaultWidthMm * k
    const h = img.defaultHeightMm * k
    const item: PrintItem = {
      id: newId('print'),
      imageId: img.id,
      cx: ref.centreX,
      cy: ref.kind === 'neck' ? ref.topY + NEW_PRINT_GAP_FROM_NECK_MM + h / 2 : p.heightMm * 0.45,
      widthMm: w,
      heightMm: h,
      angle: 0,
    }
    dispatch({ type: 'add', piece, item })
    setSelectedId(item.id)
  }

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

  return (
    <div className="app">
      <aside className="panel">
        <h1 className="app-title">{t.appTitle}</h1>
        <PrintPanel piece={piece} selected={selected} onUpload={upload} onDelete={deleteSelected} />
        <section className="card">
          <h2 className="card-title">{t.fabricSection}</h2>
          <FabricColorControl value={fabricColor} onChange={setFabricColor} />
        </section>
      </aside>
      <section className="editor" aria-label={t.editorLabel}>
        <PieceTabs value={piece} onChange={changePiece} counts={counts} />
        <PatternEditor
          piece={piece}
          items={design[piece]}
          fabricColor={fabricColor}
          selectedId={selectedId}
          onSelect={setSelectedId}
          dispatch={dispatch}
        />
        <div className="editor-hint">{t.editorHint}</div>
      </section>
      <main className="stage">
        <Viewer3D color={fabricColor} />
      </main>
    </div>
  )
}
