import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fmt, useT } from '../i18n'
import type { Step } from '../editor/prefs'

/** Шаг подсказки: элемент с data-tour="target", заголовок и текст из словаря. */
interface TourStop {
  target: string
  title: string
  text: string
  /** На телефоне элемент — в выезжающей панели: её надо открыть */
  inSheet?: boolean
}

const SEEN_KEY = 'tshirt-tour-v1'

export function tourSeen(step: Step) {
  try {
    return !!(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, boolean>)[step]
  } catch {
    return true // без хранилища не показываем подсказки при каждом заходе
  }
}

function markSeen(step: Step) {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, boolean>
    localStorage.setItem(SEEN_KEY, JSON.stringify({ ...all, [step]: true }))
  } catch {
    // приватный режим — не запоминаем
  }
}

function useStops(step: Step): TourStop[] {
  const t = useT()
  if (step === 'garment') {
    return [
      { target: 'steps', title: t.tourStepsTitle, text: t.tourStepsText },
      { target: 'garment', title: t.tourGarmentTitle, text: t.tourGarmentText, inSheet: true },
      { target: 'viewer', title: t.tourViewerTitle, text: t.tourViewerText },
      { target: 'next', title: t.tourNextTitle, text: t.tourNextText, inSheet: true },
    ]
  }
  if (step === 'print') {
    return [
      { target: 'upload', title: t.tourUploadTitle, text: t.tourUploadText, inSheet: true },
      { target: 'pieces', title: t.tourPiecesTitle, text: t.tourPiecesText },
      { target: 'editor', title: t.tourEditorTitle, text: t.tourEditorText },
      { target: 'zones', title: t.tourZonesTitle, text: t.tourZonesText },
    ]
  }
  return [
    { target: 'zip', title: t.tourZipTitle, text: t.tourZipText, inSheet: true },
    { target: 'mockup', title: t.tourMockupTitle, text: t.tourMockupText, inSheet: true },
  ]
}

const PAD = 8
const GAP = 12

function findTarget(name: string) {
  // Может быть несколько (например, шаги в шапке на компьютере и внизу на телефоне) — берём видимый
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
    const r = el.getBoundingClientRect()
    // скрытый элемент (например, выкройка, когда на телефоне открыт 3D) — пропускаем
    if (r.width < 4 || r.height < 4 || el.closest('.is-secondary') || getComputedStyle(el).visibility === 'hidden') continue
    return el
  }
  return null
}

/**
 * Короткая обучалка для шага: затемнение с «окном» вокруг нужного элемента и карточка с текстом.
 * Показывается один раз на каждый шаг; повторить — кнопка «?» в шапке.
 */
export function Tour({ step, onOpenSheet, onClose }: { step: Step; onOpenSheet: () => void; onClose: () => void }) {
  const t = useT()
  const all = useStops(step)
  const [stops, setStops] = useState<TourStop[] | null>(null)
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const [cardH, setCardH] = useState(0)

  // Открываем панель (на телефоне), ждём, пока она выедет, и оставляем только видимые элементы
  useEffect(() => {
    if (all.some((s) => s.inSheet)) onOpenSheet()
    const id = window.setTimeout(() => {
      const visible = all.filter((s) => findTarget(s.target))
      if (visible.length === 0) {
        markSeen(step)
        onClose()
      } else setStops(visible)
    }, 350)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- набор подсказок определяется шагом
  }, [step])

  const stop = stops?.[i]
  const measure = useCallback(() => {
    const el = stop && findTarget(stop.target)
    setRect(el ? el.getBoundingClientRect() : null)
  }, [stop])

  useEffect(() => {
    if (!stop) return
    findTarget(stop.target)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const id = window.setTimeout(measure, 250)
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.clearTimeout(id)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [stop, measure])

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight)
    nextRef.current?.focus()
  }, [stop, rect])

  const finish = useCallback(() => {
    markSeen(step)
    onClose()
  }, [step, onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        finish()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [finish])

  if (!stops || !stop) return null
  const last = i === stops.length - 1

  // Карточка — под элементом, если там хватает места, иначе над ним; на узком экране — во всю ширину
  const vw = window.innerWidth
  const vh = window.innerHeight
  const cardW = Math.min(360, vw - 32)
  let top = vh / 2 - cardH / 2
  let left = (vw - cardW) / 2
  if (rect) {
    const below = rect.bottom + PAD + GAP
    const above = rect.top - PAD - GAP - cardH
    if (below + cardH <= vh - 16) top = below
    else if (above >= 16) top = above
    else top = Math.max(16, vh - cardH - 16)
    left = Math.min(Math.max(16, rect.left + rect.width / 2 - cardW / 2), vw - cardW - 16)
  }

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={stop.title}>
      {rect ? (
        <div
          className="tour-hole"
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
      ) : (
        <div className="tour-dim" />
      )}
      <div ref={cardRef} className="tour-card" style={{ top, left, width: cardW }}>
        <div className="tour-count">{fmt(t.tourCount, { n: i + 1, total: stops.length })}</div>
        <h2 className="tour-title">{stop.title}</h2>
        <p className="tour-text">{stop.text}</p>
        <div className="tour-actions">
          <div className="tour-dots" aria-hidden="true">
            {stops.map((_, k) => (
              <span key={k} className={k === i ? 'is-active' : undefined} />
            ))}
          </div>
          {!last && (
            <button type="button" className="button tour-skip" onClick={finish}>
              {t.tourSkip}
            </button>
          )}
          <button type="button" ref={nextRef} className="button button-primary" onClick={() => (last ? finish() : setI(i + 1))}>
            {last ? t.tourDone : t.tourNext}
          </button>
        </div>
      </div>
    </div>
  )
}
