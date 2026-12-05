import { useState } from 'react'
import { fmt, useT } from '../i18n'
import { printablePieces, type Design, type PrintPieceId } from '../editor/design'
import { isPrintOk } from '../editor/zones'
import { ExportTooLargeError, PX_PER_MM, downloadBlob, mmToExportPx, printBounds, renderPiecePng } from '../editor/exportPrints'
import { MOCKUP_LONG_SIDE_PX, mockup, mockupFileName } from '../editor/mockup'
import { usePieceName } from './PieceTabs'


export function ExportPanel({ design }: { design: Design }) {
  const t = useT()
  const pieceName = usePieceName()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pieces = printablePieces().filter((p) => design[p.id].length > 0)
  const hasProblems = pieces.some((p) => design[p.id].some((it) => !isPrintOk(it)))

  const exportPiece = async (id: PrintPieceId) => {
    const file = await renderPiecePng(id, design[id])
    if (file) downloadBlob(file.blob, file.name)
  }

  const run = async (key: string, job: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    // дать React показать «Готовлю…» до тяжёлой отрисовки
    await new Promise((r) => setTimeout(r, 30))
    try {
      await job()
    } catch (e) {
      setError(e instanceof ExportTooLargeError ? fmt(t.exportTooLarge, { piece: pieceName(key as PrintPieceId) }) : String(e))
    } finally {
      setBusy(null)
    }
  }

  const exportAll = () =>
    run('all', async () => {
      for (const p of pieces) {
        setBusy(p.id)
        await exportPiece(p.id)
        // браузеры не любят пачку загрузок в один момент
        await new Promise((r) => setTimeout(r, 400))
      }
    })

  const exportMockup = () =>
    run('mockup', async () => {
      const blob = await mockup.capture?.(MOCKUP_LONG_SIDE_PX)
      if (!blob) {
        setError(t.exportMockupFailed)
        return
      }
      downloadBlob(blob, mockupFileName())
    })

  return (
    <section className="card">
      <h2 className="card-title">{t.exportSection}</h2>
      <div className="field">
        <span className="field-label">{t.exportPrintFiles}</span>
        {pieces.length === 0 ? (
          <p className="muted">{t.exportEmpty}</p>
        ) : (
          <>
            <ul className="export-list">
              {pieces.map((p) => {
                const b = printBounds(design[p.id])!
                // размер файла — с округлением до целых пикселей 300 dpi, как в самом файле
                const w = Math.round(mmToExportPx(b.w) / PX_PER_MM)
                const h = Math.round(mmToExportPx(b.h) / PX_PER_MM)
                return (
                  <li key={p.id} className="export-row">
                    <span>
                      {pieceName(p.id)}
                      <span className="muted-inline">
                        {' '}
                        {w} × {h} {t.mm}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="button button-small"
                      disabled={busy !== null}
                      onClick={() => run(p.id, () => exportPiece(p.id))}
                    >
                      {busy === p.id ? t.exportBusy : t.exportPiece}
                    </button>
                  </li>
                )
              })}
            </ul>
            {pieces.length > 1 && (
              <button type="button" className="button button-primary" disabled={busy !== null} onClick={exportAll}>
                {busy === 'all' ? t.exportBusy : t.exportAll}
              </button>
            )}
            <span className="field-hint">{t.exportHint}</span>
            {hasProblems && <span className="field-error">{t.exportZoneWarning}</span>}
          </>
        )}
      </div>
      <div className="field">
        <button type="button" className="button" disabled={busy !== null} onClick={exportMockup}>
          {busy === 'mockup' ? t.exportBusy : t.exportMockup}
        </button>
        <span className="field-hint">{t.exportMockupHint}</span>
      </div>
      {error && <span className="field-error">{error}</span>}
    </section>
  )
}
