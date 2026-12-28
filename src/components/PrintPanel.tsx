import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fmt, useT } from '../i18n'
import { pieceById, pieceReference, printOffsets, rotatedHalfSize, type Crop, type PrintItem, type PrintPieceId } from '../editor/design'
import { printQuality, type PrintQuality } from '../editor/quality'
import { getImage } from '../editor/images'
import { CropDialog } from './CropDialog'
import { TextControls } from './TextControls'
import type { TextSpec } from '../editor/text'
import { NumField, formatNum } from './NumField'
import { usePieceName } from './PieceTabs'
import { zoneById, zoneRect, zoneStatus, zonesForPiece } from '../editor/zones'
import { EffectControls } from './EffectControls'
import { Section } from './Section'
import type { PrintEffect } from '../editor/effects'

interface Props {
  piece: PrintPieceId
  selected: PrintItem | null
  onUpload: (file: File) => Promise<void>
  onDelete: () => void
  onZone: (zoneId: string) => void
  onEffect: (effect: PrintEffect | null) => void
  onPatch: (patch: Partial<PrintItem>, coalesce?: string) => void
  fabricColor: string
  /** id поля выбора файла — чтобы кнопка «Загрузить» могла быть и вне панели */
  inputId?: string
  /** В буфере обмена оказалась картинка — вставляем её, а не скопированный принт */
  onPasteImage?: () => void
  /** Все принты детали — для списка слоёв */
  items: PrintItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  onLayer: (id: string, action: 'up' | 'down' | 'hide') => void
  onCrop: (crop: Crop | null) => void
  onAddText: () => Promise<void>
  onText: (patch: Partial<TextSpec>) => void
}

export function PrintPanel({ piece, selected, onUpload, onDelete, onZone, onEffect, onPatch, fabricColor, inputId, onPasteImage, items, selectedId, onSelect, onLayer, onCrop, onAddText, onText }: Props) {
  const t = useT()
  const pieceName = usePieceName()
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const handleFiles = async (files: FileList | null) => {
    setError(null)
    for (const file of Array.from(files ?? [])) {
      try {
        await onUpload(file)
      } catch {
        setError(fmt(t.uploadError, { name: file.name }))
      }
    }
    if (inputRef.current) inputRef.current.value = ''
  }

  // Ctrl+V с картинкой в буфере (скриншот, скопированный файл) — как загрузка файла
  const pasteRef = useRef({ handleFiles, onPasteImage })
  pasteRef.current = { handleFiles, onPasteImage }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest?.('input, textarea, select, [contenteditable]')) return
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'))
      if (files.length === 0) return
      e.preventDefault()
      pasteRef.current.onPasteImage?.()
      const dt = new DataTransfer()
      files.forEach((f) => dt.items.add(f))
      void pasteRef.current.handleFiles(dt.files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  return (
    <section className="card">
      <h2 className="card-title">{t.printSection}</h2>
      <div className="field" data-tour="upload">
        <button type="button" className="button button-primary" onClick={() => inputRef.current?.click()}>
          {t.uploadPrint}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            setError(null)
            onAddText().catch(() => setError(t.textFontError))
          }}
        >
          {t.addText}
        </button>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="image/png,image/svg+xml,.png,.svg"
          multiple
          hidden
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <span className="field-hint only-wide">{fmt(t.uploadHint, { piece: pieceName(piece) })} {t.pasteHint}</span>
        {error && <span className="field-error">{error}</span>}
      </div>
      {items.length > 0 && <Layers items={items} selectedId={selectedId} onSelect={onSelect} onLayer={onLayer} />}
      {selected ? <PrintInfo key={selected.id} piece={piece} item={selected} onDelete={onDelete} onZone={onZone} onPatch={onPatch} onCrop={onCrop} onText={onText}>
          <EffectControls item={selected} fabricColor={fabricColor} onChange={onEffect} />
        </PrintInfo> : <p className="muted only-wide">{t.noSelection}</p>}
    </section>
  )
}

function PrintInfo({ piece, item, onDelete, onZone, onPatch, onCrop, onText, children }: {
  onText: (patch: Partial<TextSpec>) => void
  onCrop: (crop: Crop | null) => void
  children?: ReactNode
  piece: PrintPieceId
  item: PrintItem
  onDelete: () => void
  onZone: (zoneId: string) => void
  onPatch: (patch: Partial<PrintItem>, coalesce?: string) => void
}) {
  const t = useT()
  const [locked, setLocked] = useState(true)
  const [cropping, setCropping] = useState(false)
  const img = getImage(item.imageId)
  const status = zoneStatus(item)
  const ref = pieceReference(pieceById(piece))
  const off = printOffsets(pieceById(piece), item)
  const quality = printQuality(item)

  /** Новый размер: верхний край и центр по горизонтали остаются на месте (отступ от горловины не меняется). */
  const resize = (w: number, h: number, coalesce?: string) => {
    const top = item.cy - rotatedHalfSize(item).halfH
    const next = { ...item, widthMm: Math.max(1, w), heightMm: Math.max(1, h) }
    onPatch({ widthMm: next.widthMm, heightMm: next.heightMm, cy: top + rotatedHalfSize(next).halfH }, coalesce)
  }
  const setWidth = (w: number, c?: string) => resize(w, locked ? (item.heightMm * w) / item.widthMm : item.heightMm, c)
  const setHeight = (h: number, c?: string) => resize(locked ? (item.widthMm * h) / item.heightMm : item.widthMm, h, c)
  const setTop = (v: number, c?: string) => onPatch({ cy: ref.topY + v + rotatedHalfSize(item).halfH }, c)
  const setCentre = (v: number, c?: string) => onPatch({ cx: ref.centreX + v }, c)
  const setAngle = (v: number, c?: string) => onPatch({ angle: ((((v + 180) % 360) + 360) % 360) - 180 }, c)
  const key = (f: string) => `num:${item.id}:${f}`

  return (
    <>
      {item.text && <TextControls key={item.id} spec={item.text} onChange={onText} />}
      <Section id="size" title={t.sectionSize}>
        <div className="num-grid">
          <NumField id="print-w" label={t.printWidth} unit={t.mm} value={item.widthMm} onCommit={(v) => setWidth(v)} onStep={(v) => setWidth(v, key('size'))} />
          <button
            type="button"
            className="icon-button num-lock"
            aria-pressed={locked}
            aria-label={locked ? t.ratioLocked : t.ratioUnlocked}
            title={locked ? t.ratioLocked : t.ratioUnlocked}
            onClick={() => setLocked((v) => !v)}
          >
            <LockIcon locked={locked} />
          </button>
          <NumField id="print-h" label={t.printHeight} unit={t.mm} value={item.heightMm} onCommit={(v) => setHeight(v)} onStep={(v) => setHeight(v, key('size'))} />
          <NumField
            id="print-top"
            label={{ neck: t.fromNeck, sleeveTop: t.fromSleeveTop, pieceTop: t.fromPieceTop }[off.kind]}
            unit={t.mm}
            value={off.fromTopMm}
            onCommit={(v) => setTop(v)}
            onStep={(v) => setTop(v, key('top'))}
          />
          <span />
          <NumField
            id="print-x"
            label={t.fromCentre}
            unit={t.mm}
            value={off.fromCentreMm}
            onCommit={(v) => setCentre(v)}
            onStep={(v) => setCentre(v, key('x'))}
          />
          <NumField id="print-angle" label={t.rotation} unit="°" value={item.angle} step={1} bigStep={15} onCommit={(v) => setAngle(v)} onStep={(v) => setAngle(v, key('angle'))} />
          <span />
          <button type="button" className="button" disabled={Math.abs(off.fromCentreMm) < 0.05} onClick={() => setCentre(0)}>
            {t.centreButton}
          </button>
        </div>
        <span className="field-hint">{t.centreSignHint}</span>
        {quality && <QualityRow q={quality} onFit={(w, h) => resize(w, h)} />}
      </Section>
      <Section id="align" title={t.sectionAlign}>
        <AlignRow item={item} onPatch={onPatch} />
      </Section>
      <Section id="transform" title={t.sectionTransform}>
        <div className="print-actions" role="group" aria-label={t.printActions}>
          <button type="button" className="button" title={t.rotateLeft} aria-label={t.rotateLeft} onClick={() => setAngle(item.angle - 90)}>
            <RotateIcon /> 90°
          </button>
          <button type="button" className="button" title={t.rotateRight} aria-label={t.rotateRight} onClick={() => setAngle(item.angle + 90)}>
            <RotateIcon right /> 90°
          </button>
          <button type="button" className="button" aria-pressed={!!item.flipX} onClick={() => onPatch({ flipX: !item.flipX })}>
            <MirrorIcon /> {t.mirror}
          </button>
          <button type="button" className="button" aria-pressed={!!item.crop} disabled={!img} onClick={() => setCropping(true)}>
            <CropIcon /> {t.crop}
          </button>
        </div>
      </Section>
      {cropping && img && <CropDialog img={img} crop={item.crop} onApply={onCrop} onClose={() => setCropping(false)} />}
      <Section id="zone" title={t.zoneSection}>
        <div className="field">
          <div className="chips">
            {zonesForPiece(piece).map((z) => (
              <button
                key={z.id}
                type="button"
                className="chip"
                aria-pressed={item.zoneId === z.id}
                title={fmt(t.zoneMax, { w: z.widthMm, h: z.heightMm })}
                onClick={() => onZone(z.id)}
              >
                {t[z.nameKey]}
              </button>
            ))}
          </div>
          {status.zone === null ? (
            <span className="field-error">{t.zoneNone}</span>
          ) : status.overflowMm > 0 ? (
            <span className="field-error">
              {fmt(t.zoneOverflow, { zone: t[status.zone.nameKey], mm: Math.ceil(status.overflowMm) })}. {fmt(t.zoneMax, { w: status.zone.widthMm, h: status.zone.heightMm })}
            </span>
          ) : (
            <span className="field-hint">
              {t.zoneOk} · {fmt(t.zoneMax, { w: status.zone.widthMm, h: status.zone.heightMm }).toLowerCase()}
            </span>
          )}
        </div>
      </Section>
      {children}
      <button type="button" className="button" onClick={onDelete}>
        {t.deletePrint}
      </button>
    </>
  )
}

/** Слои детали: сверху списка — верхний принт. Порядок меняется кнопками ↑↓ (удобно и пальцем). */
function Layers({ items, selectedId, onSelect, onLayer }: {
  items: PrintItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  onLayer: (id: string, action: 'up' | 'down' | 'hide') => void
}) {
  const t = useT()
  const rows = [...items].reverse()
  return (
    <Section id="layers" title={t.layersTitle}>
      <div className="field">
      <ul className="layers">
        {rows.map((it, i) => {
          const img = getImage(it.imageId)
          const name = it.text ? fmt(t.quoted, { s: it.text.content.replace(/\n/g, ' ') }) : (img?.name ?? t.layerUnnamed)
          return (
            <li key={it.id} className={`layer${it.id === selectedId ? ' is-selected' : ''}${it.hidden ? ' is-hidden' : ''}`}>
              <button
                type="button"
                className="layer-main"
                aria-pressed={it.id === selectedId}
                disabled={it.hidden}
                onClick={() => onSelect(it.id)}
              >
                {img && <img className="layer-thumb" src={img.element.src} alt="" />}
                <span className="layer-name" title={name}>{name}</span>
              </button>
              <button type="button" className="icon-button" aria-label={t.layerUp} title={t.layerUp} disabled={i === 0} onClick={() => onLayer(it.id, 'up')}>
                <ArrowIcon up />
              </button>
              <button type="button" className="icon-button" aria-label={t.layerDown} title={t.layerDown} disabled={i === rows.length - 1} onClick={() => onLayer(it.id, 'down')}>
                <ArrowIcon />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-pressed={!it.hidden}
                aria-label={it.hidden ? t.layerShow : t.layerHide}
                title={it.hidden ? t.layerShow : t.layerHide}
                onClick={() => onLayer(it.id, 'hide')}
              >
                <EyeIcon off={it.hidden} />
              </button>
            </li>
          )
        })}
      </ul>
      {items.some((it) => it.hidden) && <span className="field-hint">{t.layerHiddenHint}</span>}
      </div>
    </Section>
  )
}

function ArrowIcon({ up }: { up?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={up ? undefined : { transform: 'scaleY(-1)' }}>
      <path d="M10 16V4M5 9l5-5 5 5" />
    </svg>
  )
}

function EyeIcon({ off }: { off?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" />
      <circle cx="10" cy="10" r="2.5" />
      {off && <path d="M3 17 17 3" />}
    </svg>
  )
}

type Align = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom'
const ALIGNS: Align[] = ['left', 'centre', 'right', 'top', 'middle', 'bottom']

/** Выравнивание принта по краям и центру его зоны печати (с учётом поворота). */
function AlignRow({ item, onPatch }: { item: PrintItem; onPatch: (patch: Partial<PrintItem>) => void }) {
  const t = useT()
  const zone = zoneById(item.zoneId)
  const names: Record<Align, string> = {
    left: t.alignLeft, centre: t.alignCentre, right: t.alignRight, top: t.alignTop, middle: t.alignMiddle, bottom: t.alignBottom,
  }
  const target = (a: Align): Partial<PrintItem> => {
    if (!zone) return {}
    const r = zoneRect(zone)
    const { halfW, halfH } = rotatedHalfSize(item)
    switch (a) {
      case 'left': return { cx: r.x + halfW }
      case 'centre': return { cx: r.cx }
      case 'right': return { cx: r.x + r.w - halfW }
      case 'top': return { cy: r.y + halfH }
      case 'middle': return { cy: r.y + r.h / 2 }
      case 'bottom': return { cy: r.y + r.h - halfH }
    }
  }
  const isAt = (a: Align) => {
    const p = target(a)
    return (p.cx === undefined || Math.abs(p.cx - item.cx) < 0.05) && (p.cy === undefined || Math.abs(p.cy - item.cy) < 0.05)
  }
  return (
    <div className="field">
      <span className="field-label">{zone ? fmt(t.alignInZone, { zone: t[zone.nameKey] }) : t.alignTitle}</span>
      <div className="align-row" role="group" aria-label={t.alignTitle}>
        {ALIGNS.map((a) => (
          <button
            key={a}
            type="button"
            className="icon-button align-button"
            title={names[a]}
            aria-label={names[a]}
            disabled={!zone || isAt(a)}
            onClick={() => onPatch(target(a))}
          >
            <AlignIcon a={a} />
          </button>
        ))}
      </div>
      {!zone && <span className="field-hint">{t.alignNoZone}</span>}
    </div>
  )
}

/** Значок: линия края (или центра) и прямоугольник принта у неё. */
function AlignIcon({ a }: { a: Align }) {
  const vertical = a === 'left' || a === 'centre' || a === 'right'
  const line = { left: 3, centre: 10, right: 17, top: 3, middle: 10, bottom: 17 }[a]
  // прямоугольник 8×10, прижатый к линии
  const pos = { left: 3, centre: 6, right: 9, top: 3, middle: 6, bottom: 9 }[a]
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
      {vertical ? (
        <>
          <path d={`M${line} 2v16`} />
          <rect x={pos} y="5" width="8" height="10" rx="1.5" fill="currentColor" fillOpacity="0.25" stroke="none" />
        </>
      ) : (
        <>
          <path d={`M2 ${line}h16`} />
          <rect x="5" y={pos} width="10" height="8" rx="1.5" fill="currentColor" fillOpacity="0.25" stroke="none" />
        </>
      )}
    </svg>
  )
}

function RotateIcon({ right }: { right?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={right ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4.5 9.5a6 6 0 1 1 1.8 4.6" />
      <path d="M4 5v4.5h4.5" />
    </svg>
  )
}

function CropIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2v12h12" />
      <path d="M2 6h12v12" />
    </svg>
  )
}

function MirrorIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
      <path d="M10 3v14" strokeDasharray="2 2" />
      <path d="M7.5 6 3 14h4.5z" />
      <path d="M12.5 6 17 14h-4.5z" />
    </svg>
  )
}

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
      <path d="M8.5 11.5 11.5 8.5" opacity={locked ? 1 : 0} />
      <path d="M9 6.5 10.6 4.9a3 3 0 0 1 4.3 4.3L13.4 10.8" />
      <path d="M11 13.5 9.4 15.1a3 3 0 0 1-4.3-4.3L6.6 9.2" />
    </svg>
  )
}

function QualityRow({ q, onFit }: { q: PrintQuality; onFit: (w: number, h: number) => void }) {
  const t = useT()
  if (q.kind === 'vector') {
    return (
      <div className="quality">
        <span className="quality-dot is-good" aria-hidden="true" />
        <span>{t.qualityVector}</span>
      </div>
    )
  }
  const label = { good: t.qualityGood, ok: t.qualityOk, poor: t.qualityPoor }[q.level]
  return (
    <div className="quality-block">
      <div className="quality">
        <span className={`quality-dot is-${q.level}`} aria-hidden="true" />
        <span>
          {t.qualityLabel}: <b>{Math.round(q.dpi)} dpi</b> — {label}
        </span>
      </div>
      <span className={q.level === 'poor' ? 'field-error' : 'field-hint'}>
        {fmt(t.qualityMax, { w: formatNum(Math.floor(q.maxGoodWidthMm), t.decimalSep), h: formatNum(Math.floor(q.maxGoodHeightMm), t.decimalSep) })}
      </span>
      {q.level !== 'good' && (
        <button
          type="button"
          className="button"
          onClick={() => {
            // Целые мм вниз — чтобы точно остаться в «хорошо»; пропорции сохраняем
            const k = Math.floor(q.maxGoodWidthMm) / q.maxGoodWidthMm
            onFit(q.maxGoodWidthMm * k, q.maxGoodHeightMm * k)
          }}
        >
          {fmt(t.qualityFit, { w: Math.floor(q.maxGoodWidthMm), h: Math.floor(q.maxGoodHeightMm) })}
        </button>
      )}
    </div>
  )
}
