import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Viewer3D } from './components/Viewer3D'
import { FabricColorControl } from './components/FabricColorControl'
import { PatternEditor, type PatternFocus } from './components/PatternEditor'
import { PieceTabs, usePieceName } from './components/PieceTabs'
import { PrintPanel } from './components/PrintPanel'
import { ExportPanel } from './components/ExportPanel'
import { GarmentPicker } from './components/GarmentPicker'
import { GarmentSelect } from './components/GarmentSelect'
import { EditorToolbar } from './components/EditorToolbar'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { Tour, tourSeen } from './components/Tour'
import { NewOrderDialog, Stepper, ViewSwitch, useStepName, type View } from './components/Steps'
import {
  DEFAULT_GARMENT_ID,
  activeGarment,
  garmentEntry,
  resolveGarmentId,
  loadGarment,
  setActiveGarment,
  type GarmentKind,
  type GarmentProduct,
  type GarmentSize,
} from './config/garment'
import { moveDesignToGarment, scaleDesign } from './editor/garmentSwitch'
import { DEFAULT_MM_PER_PX, DEFAULT_TEXT, type TextSpec } from './editor/text'
import { buildTextImage, textPxSize } from './editor/textImage'
import {
  emptyDesign,
  garmentDesign,
  hasPiece,
  parkedPrints,
  hiddenCount,
  newId,
  pieceById,
  pieceReference,
  rotatedHalfSize,
  visibleDesign,
  type Crop,
  type Design,
  type DesignAction,
  type PrintItem,
  type PrintPieceId,
} from './editor/design'
import { historyReducer, initHistory } from './editor/history'
import { STEPS, loadPrefs, savePrefs, type Step } from './editor/prefs'
import { setOrder } from './editor/order'
import { clearSharedIdFromUrl, loadSharedDesign, sharedIdFromUrl } from './editor/share'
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

const PHONE = '(max-width: 767.98px)'
/** Панель снизу на телефоне: раскрыта ли на шаге сразу. На шаге «Принт» важнее выкройка. */
const UPLOAD_INPUT_ID = 'print-upload'
/** Открыли сайт по QR-коду с мокапа: номер дизайна в облаке. */
const sharedId = sharedIdFromUrl()
const startStep: Step = sharedId ? 'print' : (savedPrefs.step ?? 'garment')

export function App() {
  const t = useT()
  const stepName = useStepName()
  const [step, setStepState] = useState<Step>(startStep)
  /** Режим рабочей области: на большом экране — лекало и 3D рядом, на телефоне и планшете сразу 3D. */
  const [view, setView] = useState<View>(() => (window.matchMedia('(min-width: 1200px)').matches ? 'split' : '3d'))
  // Повернули планшет или сузили окно до телефона — «Вместе» не помещается, оставляем 3D
  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const onChange = () => mq.matches && setView((v) => (v === 'split' ? '3d' : v))
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const [sheetOpen, setSheetOpenState] = useState(loadPrefs().sheetOpen ?? true)
  const setSheetOpen = (open: boolean) => {
    setSheetOpenState(open)
    savePrefs({ sheetOpen: open })
  }
  /** Дизайн по QR-коду: открывается, открыт или не открылся (сообщение поверх 3D и выкройки). */
  const [shared, setShared] = useState<'loading' | 'opened' | 'failed' | null>(sharedId ? 'loading' : null)
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  /** Меняется при новом заказе — панель заказа пересоздаётся с пустым номером. */
  const [orderKey, setOrderKey] = useState(0)
  const [fabricColor, setFabricColor] = useState(savedPrefs.fabricColor ?? '#ffffff')
  const [history, historyDispatch] = useReducer(historyReducer, emptyDesign, initHistory)
  const design = history.present
  const [piece, setPiece] = useState<PrintPieceId>('front')
  /** Лист выкройки: на телефоне сразу крупно текущая деталь, на большом экране — все детали. */
  const [focus, setFocus] = useState<PatternFocus>(() => ({ target: window.matchMedia(PHONE).matches ? 'front' : 'all', seq: 0 }))
  const pieceName = usePieceName()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [garmentId, setGarmentId] = useState(DEFAULT_GARMENT_ID)
  const [garmentLoading, setGarmentLoading] = useState(false)
  /** С какой футболки перенесены принты — пока показываем кнопку «Масштабировать принт» */
  const [scaleFrom, setScaleFrom] = useState<string | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** Обучалка: для какого шага показана (сама открывается один раз на шаг) */
  const [tour, setTour] = useState<Step | null>(null)
  /** Скопированный принт (Ctrl+C) и деталь, с которой его взяли. */
  const clipboard = useRef<{ piece: PrintPieceId; item: PrintItem } | null>(null)
  /** Отложенная вставка скопированного принта — отменяется, если в буфере оказалась картинка. */
  const pendingPaste = useRef(0)

  /** Последний дизайн — для правок, которые завершаются асинхронно (надпись собирается после загрузки шрифта). */
  const designRef = useRef(design)
  designRef.current = design
  /** Номер последней правки надписи по каждому принту — устаревшие результаты отбрасываем. */
  const textSeq = useRef(new Map<string, number>())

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

  /** Принты на деталях текущего изделия (спрятанные при смене изделия — не показываем и не печатаем). */
  const onGarment = garmentDesign(design)
  const prevDesign = useRef<Design | null>(null)
  useEffect(() => {
    updatePrintTextures(onGarment, prevDesign.current)
    prevDesign.current = onGarment
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onGarment считается из design и изделия
  }, [design, garmentId])
  /** Плашка «Спрятано принтов» после смены изделия. */
  const [parkedShown, setParkedShown] = useState(false)
  /** «Принт удалён · Вернуть» — несколько секунд после удаления. */
  const [undoToast, setUndoToast] = useState(0)
  /** Плашка уходит тем же движением назад, потом исчезает. */
  const [undoLeaving, setUndoLeaving] = useState(false)
  const parked = parkedPrints(design)

  const hasPrints = Object.values(onGarment).some((list) => list.length > 0)

  const changeGarment = async (product: GarmentProduct, kind: GarmentKind, size: GarmentSize) => {
    const id = resolveGarmentId(product, kind, size)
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
      setParkedShown(true)
      // у нового изделия нет открытой детали (капюшон) — открываем перед
      if (!hasPiece(piece, to)) {
        setPiece('front')
        setSelectedId(null)
      }
      setGarmentId(id)
      const origin = scaleFrom ?? garmentId
      // шоппер с одеждой не сравнить — масштабировать не предлагаем
      const bag = garmentEntry(origin)?.product === 'bag' || garmentEntry(id).product === 'bag'
      setScaleFrom(hasPrints && origin !== id && !bag ? origin : null)
    } finally {
      setGarmentLoading(false)
    }
  }

  // Запоминаем футболку, цвет ткани и шаг; при заходе открываем ту же футболку на том же шаге
  useEffect(() => savePrefs({ garmentId, fabricColor, step }), [garmentId, fabricColor, step])

  /** Открыть дизайн из облака: изделие, цвет ткани и принты. */
  const openShared = async (id: string) => {
    try {
      const data = await loadSharedDesign(id)
      const g = garmentEntry(data.garmentId)
      if (!g) throw new Error('unknown garment')
      await changeGarment(g.product, g.kind, g.size)
      setFabricColor(data.fabricColor)
      historyDispatch({ type: 'reset', present: data.design })
      setSelectedId(null)
      setScaleFrom(null)
      setShared('opened')
    } catch {
      setShared('failed')
    } finally {
      clearSharedIdFromUrl()
    }
  }

  /** Куда сменился шаг: вперёд — новый въезжает справа, назад — слева (как разделы в Invoices). */
  const [stepMotion, setStepMotion] = useState<'in' | 'back' | 'rows' | null>(null)
  const setStep = (s: Step) => {
    if (s !== step) setStepMotion(STEPS.indexOf(s) > STEPS.indexOf(step) ? 'in' : 'back')
    setStepState(s)
  }
  const stepIndex = STEPS.indexOf(step)

  /** Новый заказ: принты и номер заказа — с чистого листа, изделие и цвет остаются. */
  const startNewOrder = () => {
    historyDispatch({ type: 'reset', present: emptyDesign })
    setOrder('', '')
    setOrderKey((k) => k + 1)
    setSelectedId(null)
    setPiece('front')
    setScaleFrom(null)
    clipboard.current = null
    setShared(null)
    setNewOrderOpen(false)
    setStep('garment')
  }
  useEffect(() => {
    if (sharedId) {
      void openShared(sharedId)
      return
    }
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

  /** Вкладка детали: деталь становится текущей и показывается крупно. */
  const changePiece = (id: PrintPieceId) => {
    // выделение снимаем, только если выбранный принт на другой детали: рамка у принта этой детали остаётся
    if (!design[id].some((it) => it.id === selectedId)) setSelectedId(null)
    setPiece(id)
    setFocus((f) => ({ target: id, seq: f.seq + 1 }))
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

  /** Новая надпись: строка 30 мм, встаёт в основную зону детали, как загруженная картинка. */
  const addText = async () => {
    const spec: TextSpec = { ...DEFAULT_TEXT, content: t.textDefault }
    const r = await buildTextImage(spec)
    const zone = defaultZone(piece)
    const base = { widthMm: r.widthPx * DEFAULT_MM_PER_PX, heightMm: r.heightPx * DEFAULT_MM_PER_PX, angle: 0 }
    const p = pieceById(piece)
    const item: PrintItem = {
      id: newId('print'),
      imageId: r.imageId,
      cx: pieceReference(p).centreX,
      cy: p.heightMm / 2,
      zoneId: null,
      effect: null,
      text: spec,
      ...base,
      ...(zone ? placeInZone(base, zone) : {}),
    }
    dispatch({ type: 'add', piece, item })
    setSelectedId(item.id)
  }

  /**
   * Правка надписи: картинка собирается заново. Размер букв (мм на пиксель) не меняется —
   * меняется только габарит; верхний край и центр по горизонтали остаются на месте.
   */
  const updateText = async (patch: Partial<TextSpec>) => {
    if (!selected?.text) return
    const id = selected.id
    const at = piece
    const seq = (textSeq.current.get(id) ?? 0) + 1
    textSeq.current.set(id, seq)
    const spec = { ...selected.text, ...patch }
    const old = await textPxSize(selected.imageId, selected.text)
    const r = await buildTextImage(spec)
    if (textSeq.current.get(id) !== seq) return
    const cur = designRef.current[at].find((it) => it.id === id)
    if (!cur) return
    // Обрезка относится к старой картинке — у новой её нет
    const visW = cur.widthMm / (cur.crop?.w ?? 1)
    const k = visW / old.widthPx
    const next = { ...cur, widthMm: r.widthPx * k, heightMm: r.heightPx * k, crop: undefined }
    const top = cur.cy - rotatedHalfSize(cur).halfH
    const cy = top + rotatedHalfSize(next).halfH
    dispatch(
      { type: 'update', piece: at, id, patch: { text: spec, imageId: r.imageId, widthMm: next.widthMm, heightMm: next.heightMm, crop: undefined, cy, zoneId: pickZone(at, { ...next, cy }) } },
      { coalesce: `text:${id}` },
    )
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

  /**
   * Новая обрезка: масштаб картинки (мм на пиксель) не меняется, видимая часть остаётся на том же месте
   * на изделии — меняются только размер и центр принта.
   */
  const applyCrop = (crop: Crop | null) => {
    if (!selected) return
    const full = { x: 0, y: 0, w: 1, h: 1 }
    const c0 = selected.crop ?? full
    const c1 = crop ?? full
    const sx = selected.widthMm / c0.w
    const sy = selected.heightMm / c0.h
    const lx = (c1.x + c1.w / 2 - (c0.x + c0.w / 2)) * sx * (selected.flipX ? -1 : 1)
    const ly = (c1.y + c1.h / 2 - (c0.y + c0.h / 2)) * sy
    const a = (selected.angle * Math.PI) / 180
    patchSelected({
      crop: crop ?? undefined,
      widthMm: c1.w * sx,
      heightMm: c1.h * sy,
      cx: selected.cx + lx * Math.cos(a) - ly * Math.sin(a),
      cy: selected.cy + lx * Math.sin(a) + ly * Math.cos(a),
    })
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
    setUndoToast((n) => n + 1)
  }, [dispatch, piece, selectedId])

  // Плашка «Вернуть» сама уходит через 5 секунд
  useEffect(() => {
    if (!undoToast) return
    setUndoLeaving(false)
    const id = setTimeout(() => setUndoLeaving(true), 5000)
    return () => clearTimeout(id)
  }, [undoToast])
  useEffect(() => {
    if (!undoLeaving) return
    const id = setTimeout(() => {
      setUndoToast(0)
      setUndoLeaving(false)
    }, 320)
    return () => clearTimeout(id)
  }, [undoLeaving])

  // Картинку можно бросить в любое место окна на шаге «Принт» — она уходит в то же поле загрузки, что и кнопка
  useEffect(() => {
    if (step !== 'print') return
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      const input = document.getElementById(UPLOAD_INPUT_ID) as HTMLInputElement | null
      if (!input || !e.dataTransfer?.files.length) return
      input.files = e.dataTransfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [step])

  /** Добавить копию принта на текущую деталь и выделить её. */
  const addCopy = useCallback(
    (src: PrintItem, from: PrintPieceId) => {
      let cx = src.cx + COPY_OFFSET_MM
      let cy = src.cy + COPY_OFFSET_MM
      if (from !== piece && hasPiece(from)) {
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
        // Сначала даём браузеру прислать событие paste: если в буфере картинка (скриншот, файл) —
        // вставится она. Если нет — вставляем скопированный принт.
        const copied = clipboard.current
        pendingPaste.current = window.setTimeout(() => {
          pendingPaste.current = 0
          const pasted = addCopy(copied.item, copied.piece)
          // Повторная вставка на ту же деталь — каждая следующая копия сдвинута от предыдущей.
          clipboard.current = { piece, item: pasted }
        }, 0)
        return
      }
      const sel = list.find((it) => it.id === selectedId)
      if (!sel) return
      if (mod && e.code === 'KeyC') {
        if (window.getSelection()?.toString()) return
        // Без preventDefault: событие copy ниже заменит содержимое системного буфера,
        // чтобы старый скриншот из буфера не перебил скопированный принт при вставке.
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

  // Ctrl+C по принту: в системный буфер кладём пустой текст, чтобы при вставке взялся принт, а не старый скриншот
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest?.('input, textarea, select, [contenteditable]') || window.getSelection()?.toString()) return
      if (!selectedId) return
      e.preventDefault()
      e.clipboardData?.setData('text/plain', '')
    }
    window.addEventListener('copy', onCopy)
    return () => window.removeEventListener('copy', onCopy)
  }, [selectedId])

  const cancelPendingPaste = useCallback(() => {
    window.clearTimeout(pendingPaste.current)
    pendingPaste.current = 0
  }, [])

  // Обучалка при первом заходе на шаг — после того как экран успел отрисоваться
  useEffect(() => {
    setTour(null)
    if (tourSeen(step) || shared === 'loading') return
    const id = window.setTimeout(() => setTour(step), 900)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только смена шага
  }, [step])

  const counts = Object.fromEntries(Object.entries(design).map(([k, v]) => [k, v.length])) as Record<PrintPieceId, number>
  const problems = Object.fromEntries(
    Object.entries(design).map(([k, v]) => [k, v.some((it) => !it.hidden && !isPrintOk(it))]),
  ) as Record<PrintPieceId, boolean>

  const paneClass = (v: View) => (v === view || view === 'split' ? 'is-main' : 'is-secondary')

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="app-title">{t.appTitle}</h1>
        <Stepper value={step} onChange={setStep} className="only-wide" />
        {/* Телефон: «Новый» словом — слева, на месте шагов */}
        <button type="button" className="button new-order-short only-narrow" onClick={() => setNewOrderOpen(true)} title={t.newOrder}>
          {t.newOrderShort}
        </button>
        <ViewSwitch value={view} onChange={setView} />
        <div className="topbar-actions">
        <button type="button" className="icon-button tour-button" onClick={() => setSettingsOpen(true)} title={t.settings} aria-label={t.settings}>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M15.45 8.69 L17.53 8.99 L17.53 11.01 L15.45 11.31 L14.77 12.93 L16.04 14.61 L14.61 16.04 L12.93 14.77 L11.31 15.45 L11.01 17.53 L8.99 17.53 L8.69 15.45 L7.07 14.77 L5.39 16.04 L3.96 14.61 L5.23 12.93 L4.55 11.31 L2.47 11.01 L2.47 8.99 L4.55 8.69 L5.23 7.07 L3.96 5.39 L5.39 3.96 L7.07 5.23 L8.69 4.55 L8.99 2.47 L11.01 2.47 L11.31 4.55 L12.93 5.23 L14.61 3.96 L16.04 5.39 L14.77 7.07Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            <circle cx="10" cy="10" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
        <button type="button" className="icon-button tour-button" onClick={() => setTour(step)} title={t.tourReplay} aria-label={t.tourReplay}>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="7.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M10 9v5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="10" cy="6.3" r="1" fill="currentColor" />
          </svg>
        </button>
        <button type="button" className="button new-order only-wide" onClick={() => setNewOrderOpen(true)} title={t.newOrder}>
          <span className="new-order-text">{t.newOrder}</span>
          <span className="new-order-icon icon-text" aria-hidden="true">+</span>
          <span className="visually-hidden new-order-label">{t.newOrder}</span>
        </button>
        </div>
      </header>
      <aside className="panel" data-open={sheetOpen}>
        <button type="button" className="sheet-head" aria-expanded={sheetOpen} onClick={() => {
            // шторка раскрылась — строки идут одна за другой
            if (!sheetOpen) setStepMotion('rows')
            setSheetOpen(!sheetOpen)
          }}>
          <span className="sheet-grip" aria-hidden="true" />
          <span className="sheet-title">{stepName(step)}</span>
          <span className="visually-hidden">{sheetOpen ? t.sheetCollapse : t.sheetExpand}</span>
        </button>
        <div className="panel-body" key={step} data-motion={stepMotion ?? undefined}>
          {step === 'garment' && (
            <>
              <GarmentPicker
                currentId={garmentId}
                loading={garmentLoading}
                scaleFrom={hasPrints ? scaleFrom : null}
                onChange={changeGarment}
                onScale={scalePrints}
                onDismissScale={() => setScaleFrom(null)}
              />
              <section className="card">
                <h2 className="card-title">{t.fabricSection}</h2>
                <FabricColorControl value={fabricColor} onChange={setFabricColor} />
              </section>
            </>
          )}
          {step === 'print' && (
            <PrintPanel
              piece={piece}
              selected={selected}
              onUpload={upload}
              items={design[piece]}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onLayer={(id, action) => {
                if (action === 'hide') {
                  const it = design[piece].find((i) => i.id === id)
                  if (!it) return
                  dispatch({ type: 'update', piece, id, patch: { hidden: !it.hidden } })
                  if (!it.hidden && selectedId === id) setSelectedId(null)
                } else dispatch({ type: 'move', piece, id, by: action === 'up' ? 1 : -1 })
              }}
              onPasteImage={cancelPendingPaste}
              onDelete={deleteSelected}
              onZone={moveToZone}
              onEffect={setEffect}
              onPatch={patchSelected}
              onCrop={applyCrop}
              onAddText={addText}
              onText={updateText}
              fabricColor={fabricColor}
              inputId={UPLOAD_INPUT_ID}
            />
          )}
          {step === 'order' && <ExportPanel key={orderKey} design={visibleDesign(onGarment)} hiddenCount={hiddenCount(onGarment)} fabricColor={fabricColor} garmentId={garmentId} />}
        </div>
        <div className="panel-nav">
          {stepIndex > 0 && (
            <button type="button" className="button nav-back" onClick={() => setStep(STEPS[stepIndex - 1])}>
              <svg className="nav-arrow" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M12 4.5 6.5 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="nav-text">{t.back}</span>
              <span className="visually-hidden nav-label">{t.back}</span>
            </button>
          )}
          {stepIndex < STEPS.length - 1 && (
            <button type="button" className="button button-primary nav-next" data-tour="next" onClick={() => setStep(STEPS[stepIndex + 1])}>
              <svg className="nav-arrow" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M8 4.5 13.5 10 8 15.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="nav-text">{t.next}</span>
              <span className="visually-hidden nav-label">{t.next}</span>
            </button>
          )}
        </div>
      </aside>
      <div className="work" data-view={view}>
        <Stepper value={step} onChange={setStep} flat className="only-narrow" />
        {undoToast > 0 && (
          <div className="share-notice undo-toast notice m-toast" data-leaving={undoLeaving || undefined} role="status">
            <span>{t.printDeleted}</span>
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                undo()
                setUndoToast(0)
              }}
            >
              {t.undoDelete}
            </button>
          </div>
        )}
        {parkedShown && parked.count > 0 && !shared && (
          <div className="share-notice parked-notice notice m-toast" role="status">
            <span>{fmt(t.parkedNotice, { n: parked.count, pieces: parked.pieces.map((p) => pieceName(p).toLowerCase()).join(', ') })}</span>
            <button type="button" className="icon-button" onClick={() => setParkedShown(false)} aria-label={t.close}>
              <span aria-hidden="true" className="icon-text">×</span>
            </button>
          </div>
        )}
        {shared && (
          <div className={`share-notice notice m-toast${shared === 'failed' ? ' is-error' : ''}`} role="status">
            <span>{{ loading: t.sharedLoading, opened: t.sharedOpened, failed: t.sharedFailed }[shared]}</span>
            {shared !== 'loading' && (
              <button type="button" className="icon-button" onClick={() => setShared(null)} aria-label={t.close}>
                <span aria-hidden="true" className="icon-text">×</span>
              </button>
            )}
          </div>
        )}
        <section className={`editor ${paneClass('pattern')}`} aria-label={t.editorLabel}>
          <PieceTabs value={piece} onChange={changePiece} counts={counts} problems={problems} />
          <div className="editor-body">
            <PatternEditor
              design={onGarment}
              garmentId={garmentId}
              fabricColor={fabricColor}
              selectedId={selectedId}
              activePiece={piece}
              focus={focus}
              onSelect={(sel) => {
                if (sel) setPiece(sel.piece)
                setSelectedId(sel?.id ?? null)
              }}
              onActivatePiece={setPiece}
              dispatch={dispatch}
              onCommit={commit}
              zoneLabel={zoneLabel}
              pieceName={pieceName}
            />
            <EditorToolbar
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={undo}
              onRedo={redo}
              onShortcuts={() => setShortcutsOpen(true)}
            />
          </div>
          <div className="editor-hint only-wide">
            {t.editorHint}
            <span className="only-keyboard">{t.editorHintKeys}</span>
          </div>
        </section>
        <main className={`stage ${paneClass('3d')}`}>
          <Viewer3D
            color={fabricColor}
            garmentId={garmentId}
            design={onGarment}
            corner={<GarmentSelect currentId={garmentId} loading={garmentLoading} onChange={changeGarment} />}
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
      </div>
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {tour && <Tour key={tour} step={tour} onOpenSheet={() => setSheetOpen(true)} onClose={() => setTour(null)} />}
      {newOrderOpen && <NewOrderDialog onConfirm={startNewOrder} onClose={() => setNewOrderOpen(false)} />}
    </div>
  )
}
