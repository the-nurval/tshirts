import { useRef, useState } from 'react'
import { fmt, useT } from '../i18n'
import { pieceById, printOffsets, type PrintItem, type PrintPieceId } from '../editor/design'
import { usePieceName } from './PieceTabs'

interface Props {
  piece: PrintPieceId
  selected: PrintItem | null
  onUpload: (file: File) => Promise<void>
  onDelete: () => void
}

export function PrintPanel({ piece, selected, onUpload, onDelete }: Props) {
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
      {selected ? <PrintInfo piece={piece} item={selected} onDelete={onDelete} /> : <p className="muted">{t.noSelection}</p>}
    </section>
  )
}

function PrintInfo({ piece, item, onDelete }: { piece: PrintPieceId; item: PrintItem; onDelete: () => void }) {
  const t = useT()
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
      <button type="button" className="button" onClick={onDelete}>
        {t.deletePrint}
      </button>
    </>
  )
}
