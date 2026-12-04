import { useRef, useState, type ReactNode } from 'react'
import { fmt, useT } from '../i18n'
import { pieceById, printOffsets, type PrintItem, type PrintPieceId } from '../editor/design'
import { usePieceName } from './PieceTabs'
import { zoneStatus, zonesForPiece } from '../editor/zones'
import { EffectControls } from './EffectControls'
import type { PrintEffect } from '../editor/effects'

interface Props {
  piece: PrintPieceId
  selected: PrintItem | null
  onUpload: (file: File) => Promise<void>
  onDelete: () => void
  onZone: (zoneId: string) => void
  onEffect: (effect: PrintEffect | null) => void
  fabricColor: string
}

export function PrintPanel({ piece, selected, onUpload, onDelete, onZone, onEffect, fabricColor }: Props) {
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

  return (
    <section className="card">
      <h2 className="card-title">{t.printSection}</h2>
      <div className="field">
        <button type="button" className="button button-primary" onClick={() => inputRef.current?.click()}>
          {t.uploadPrint}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/svg+xml,.png,.svg"
          multiple
          hidden
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <span className="field-hint">{fmt(t.uploadHint, { piece: pieceName(piece) })}</span>
        {error && <span className="field-error">{error}</span>}
      </div>
      {selected ? <PrintInfo piece={piece} item={selected} onDelete={onDelete} onZone={onZone}>
          <EffectControls item={selected} fabricColor={fabricColor} onChange={onEffect} />
        </PrintInfo> : <p className="muted">{t.noSelection}</p>}
    </section>
  )
}

function PrintInfo({ piece, item, onDelete, onZone, children }: {
  children?: ReactNode
  piece: PrintPieceId
  item: PrintItem
  onDelete: () => void
  onZone: (zoneId: string) => void
}) {
  const t = useT()
  const status = zoneStatus(item)
  const off = printOffsets(pieceById(piece), item)
  const mm = (v: number) => `${Math.round(v)} ${t.mm}`
  const side = Math.round(off.fromCentreMm) === 0 ? '' : off.fromCentreMm < 0 ? ` ${t.toLeft}` : ` ${t.toRight}`
  return (
    <>
      <dl className="stats">
        <dt>{t.printSize}</dt>
        <dd>
          {Math.round(item.widthMm)} × {Math.round(item.heightMm)} {t.mm}
        </dd>
        <dt>{off.kind === 'neck' ? t.fromNeck : t.fromSleeveTop}</dt>
        <dd>{mm(off.fromTopMm)}</dd>
        <dt>{t.fromCentre}</dt>
        <dd>
          {mm(Math.abs(off.fromCentreMm))}
          {side}
        </dd>
        <dt>{t.rotation}</dt>
        <dd>{Math.round(item.angle)}°</dd>
      </dl>
      <div className="field">
        <span className="field-label">{t.zoneSection}</span>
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
      {children}
      <button type="button" className="button" onClick={onDelete}>
        {t.deletePrint}
      </button>
    </>
  )
}
