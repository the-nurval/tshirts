import { garmentLabel } from '../editor/garmentLabel'
import { useState } from 'react'
import { fmt, useT } from '../i18n'
import { pieceById, pieceReference, printablePieces, printOffsets, type Design, type PrintPieceId } from '../editor/design'
import { makeZip } from '../editor/zip'
import { printQuality } from '../editor/quality'
import { getImage } from '../editor/images'
import { fileTag, getOrderName, savedOrderInput, setOrder } from '../editor/order'
import { isPrintOk } from '../editor/zones'
import { ExportTooLargeError, PX_PER_MM, downloadBlob, mmToExportPx, printBounds, renderPiecePng } from '../editor/exportPrints'
import { mockupFileName } from '../editor/mockup'
import { garmentFacts, printFacts, renderMockupSheet, type SheetText } from '../editor/mockupSheet'
import type { EffectMode } from '../editor/effects'
import { usePieceName } from './PieceTabs'
import { InfoIcon } from './InfoIcon'
import { cloudEnabled } from '../config/cloud'
import { shareDesign } from '../editor/share'
import { renderSpecPages, type SpecText } from '../editor/specSheet'
import { canvasesToPdf } from '../editor/pdf'
import { exportFileName } from '../editor/exportPrints'


export function ExportPanel({ design, hiddenCount, fabricColor, garmentId }: { design: Design; hiddenCount: number; fabricColor: string; garmentId: string }) {
  const t = useT()
  const pieceName = usePieceName()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState(false)
  const [order, setOrderInput] = useState(savedOrderInput)
  const changeOrder = (patch: Partial<typeof order>) => {
    const next = { ...order, ...patch }
    setOrderInput(next)
    setOrder(next.number, next.client)
  }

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
      setError(e instanceof ExportTooLargeError ? fmt(t.exportTooLarge, { piece: pieceName(key as PrintPieceId) }) : e instanceof Error ? e.message : String(e))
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

  /** Ссылка для QR-кода: дизайн сохраняется в облако. Не вышло — мокап всё равно делаем, но без QR и с предупреждением. */
  const qrLink = async () => {
    if (!cloudEnabled()) return null
    try {
      return await shareDesign(design, garmentId, fabricColor)
    } catch {
      return null
    }
  }

  const exportMockup = () =>
    run('mockup', async () => {
      const link = await qrLink()
      const blob = await renderMockupSheet(design, fabricColor, sheetText(), link)
      if (!blob) {
        setError(t.exportMockupFailed)
        return
      }
      downloadBlob(blob, mockupFileName())
      if (cloudEnabled() && !link) setError(t.qrFailed)
    })

  /** Готовый к отправке мокап — если браузер не дал открыть меню «Поделиться» сразу после долгой подготовки. */
  const [shareReady, setShareReady] = useState<{ file: File; link: string | null } | null>(null)
  const [shareNote, setShareNote] = useState<string | null>(null)

  const sendShare = async (file: File, link: string | null) => {
    const data: ShareData = { files: [file], ...(link ? { text: link } : {}) }
    if (navigator.canShare?.(data)) {
      try {
        await navigator.share(data)
        setShareReady(null)
      } catch (e) {
        // Меню не открылось из-за паузы на подготовку — даём нажать ещё раз
        if (e instanceof DOMException && e.name === 'NotAllowedError') setShareReady({ file, link })
        else setShareReady(null)
      }
      return
    }
    // Компьютер без меню «Поделиться»: ссылку — в буфер, мокап — в загрузки
    downloadBlob(file, file.name)
    if (link) await navigator.clipboard?.writeText(link).catch(() => {})
    setShareReady(null)
    setShareNote(link ? t.shareCopied : t.shareDownloaded)
  }

  const share = () => {
    if (shareReady) return void sendShare(shareReady.file, shareReady.link)
    void run('share', async () => {
      setShareNote(null)
      const link = await qrLink()
      const blob = await renderMockupSheet(design, fabricColor, sheetText(), link)
      if (!blob) {
        setError(t.exportMockupFailed)
        return
      }
      await sendShare(new File([blob], mockupFileName(), { type: 'image/png' }), link)
      if (cloudEnabled() && !link) setError(t.qrFailed)
    })
  }

  /** Размер файла печати детали — с округлением до целых пикселей 300 dpi, как в самом файле. */
  const fileSize = (p: PrintPieceId) => {
    const b = printBounds(design[p])!
    return { w: mmToExportPx(b.w) / PX_PER_MM, h: mmToExportPx(b.h) / PX_PER_MM }
  }

  const specText = (): SpecText => {
    const effectName: Record<EffectMode, string> = { halftone: t.effectHalftone, halftoneSoft: t.effectHalftoneSoft, grunge: t.effectGrunge }
    return {
      title: t.specTitle,
      orderLine: getOrderName() ? fmt(t.orderLine, { name: getOrderName() }) : '',
      garmentLine: garmentLabel(t, garmentFacts()),
      fabricLine: fmt(t.sheetFabric, { hex: fabricColor.toUpperCase() }),
      dateLine: new Date().toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' }),
      pageLine: (n, total) => fmt(t.specPage, { n, total }),
      pieceName,
      fileLine: (p) => {
        const s = fileSize(p)
        return fmt(t.specFile, { name: exportFileName(p, s.w, s.h), w: Math.round(s.w), h: Math.round(s.h) })
      },
      refName: (kind) => ({ neck: t.specFromNeck, sleeveTop: t.specFromSleeveTop, pieceTop: t.specFromPieceTop })[kind],
      centreName: t.fromCentre,
      columns: { n: '№', print: t.specColPrint, size: t.specColSize, top: '', centre: t.specColCentre, angle: t.specColAngle, effect: t.specColEffect },
      printName: (it) => (it.text ? fmt(t.quoted, { s: it.text.content.replace(/\n/g, ' ') }) : (getImage(it.imageId)?.name ?? '')),
      effectName: (it) => (it.effect ? effectName[it.effect.mode].toLowerCase() : '—'),
      mm: t.mm,
      left: t.toLeft,
      right: t.toRight,
      centred: t.sheetCentred,
      footer: t.specFooter,
    }
  }

  const specPdf = () => canvasesToPdf(renderSpecPages(design, fabricColor, specText()))

  const exportSpec = () =>
    run('spec', async () => {
      downloadBlob(await specPdf(), `spec_${fileTag()}.pdf`)
    })

  /** Текст «куда класть»: по каждому файлу — размер, положение на детали и принты внутри. */
  const placementText = (files: { piece: PrintPieceId; name: string; widthMm: number; heightMm: number; widthPx: number; heightPx: number }[]) => {
    const g = garmentFacts()
    const mm = (v: number) => `${Math.round(v)} ${t.mm}`
    const side = (v: number) => (Math.round(v) === 0 ? t.sheetCentred : fmt(t.sheetFromCentre, { mm: Math.abs(Math.round(v)), side: v < 0 ? t.toLeft : t.toRight }))
    const lines = [
      ...(getOrderName() ? [fmt(t.orderLine, { name: getOrderName() })] : []),
      fmt(t.placeTitle, { garment: garmentLabel(t, g) }),
      fmt(t.sheetFabric, { hex: fabricColor.toUpperCase() }),
      new Date().toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' }),
      '',
      t.placeIntro,
      t.placeSides,
    ]
    for (const f of files) {
      const piece = pieceById(f.piece)
      const ref = pieceReference(piece)
      const b = printBounds(design[f.piece])!
      const fromRef = { neck: t.sheetFromNeck, sleeveTop: t.sheetFromSleeveTop, pieceTop: t.sheetFromPieceTop }[ref.kind]
      lines.push(
        '',
        `${pieceName(f.piece).toUpperCase()} — ${f.name}`,
        fmt(t.placeFileSize, { w: Math.round(f.widthMm), h: Math.round(f.heightMm), pw: f.widthPx, ph: f.heightPx }),
        fmt(t.placeWhere, { top: fmt(fromRef, { mm: Math.round(b.y - ref.topY) }), centre: side(b.x + b.w / 2 - ref.centreX) }),
        t.placePrints,
      )
      design[f.piece].forEach((it, i) => {
        const o = printOffsets(piece, it)
        const q = printQuality(it)
        const parts = [
          `${mm(it.widthMm).replace(` ${t.mm}`, '')} × ${mm(it.heightMm)}`,
          fmt(fromRef, { mm: Math.round(o.fromTopMm) }),
          side(o.fromCentreMm),
        ]
        if (Math.round(it.angle) !== 0) parts.push(fmt(t.placeAngle, { deg: Math.round(it.angle) }))
        if (it.effect) parts.push(fmt(t.placeEffect, { name: { halftone: t.effectHalftone, halftoneSoft: t.effectHalftoneSoft, grunge: t.effectGrunge }[it.effect.mode].toLowerCase() }))
        if (q?.kind === 'raster') parts.push(fmt(t.placeQuality, { dpi: Math.round(q.dpi), level: { good: t.qualityGood, ok: t.qualityOk, poor: t.qualityPoor }[q.level] }))
        if (q?.kind === 'vector') parts.push(t.placeVector)
        if (!isPrintOk(it)) parts.push(t.placeOutOfZone)
        lines.push(`  ${i + 1}. ${parts.join(', ')}`)
      })
    }
    // BOM и CRLF — чтобы и старый Блокнот Windows открыл без «кракозябр»
    return '\uFEFF' + lines.join('\r\n') + '\r\n'
  }

  const exportZip = () =>
    run('zip', async () => {
      const files: { name: string; data: Blob | string }[] = []
      const rendered = []
      for (const p of pieces) {
        let file
        try {
          file = await renderPiecePng(p.id, design[p.id])
        } catch (e) {
          if (e instanceof ExportTooLargeError) throw new Error(fmt(t.exportTooLarge, { piece: pieceName(p.id) }))
          throw e
        }
        if (!file) continue
        files.push({ name: file.name, data: file.blob })
        rendered.push({ piece: p.id, ...file })
      }
      files.push({ name: `placement_${fileTag()}.txt`, data: placementText(rendered) })
      files.push({ name: `spec_${fileTag()}.pdf`, data: await specPdf() })
      const link = await qrLink()
      const sheet = await renderMockupSheet(design, fabricColor, sheetText(), link)
      if (sheet) files.push({ name: mockupFileName(), data: sheet })
      const zip = await makeZip(files)
      downloadBlob(zip, mockupFileName().replace(/^mockup_/, 'order_').replace(/\.png$/, '.zip'))
      if (cloudEnabled() && !link) setError(t.qrFailed)
    })

  const sheetText = (): SheetText => {
    const g = garmentFacts()
    const effectName: Record<EffectMode, string> = { halftone: t.effectHalftone, halftoneSoft: t.effectHalftoneSoft, grunge: t.effectGrunge }
    const n = pieces.length
    const now = new Date()
    return {
      views: {
        front: t.viewFront,
        quarterFront: t.viewQuarterFront,
        sideLeft: t.pieceSleeveLeft,
        sideRight: t.pieceSleeveRight,
        quarterBack: t.viewQuarterBack,
        back: t.pieceBack,
      },
      garment: t.garmentSection,
      orderLine: getOrderName() ? fmt(t.orderLine, { name: getOrderName() }) : '',
      prints: t.sheetPrints,
      files: t.exportPrintFiles,
      garmentLine: garmentLabel(t, g),
      fabricLine: fmt(t.sheetFabric, { hex: fabricColor.toUpperCase() }),
      printLine: (piece, i) => {
        const f = printFacts(design, piece, i)
        const top = Math.round(f.fromTopMm)
        const ctr = Math.round(f.fromCentreMm)
        const parts = [
          `${Math.round(f.item.widthMm)} × ${Math.round(f.item.heightMm)} ${t.mm}`,
          fmt({ neck: t.sheetFromNeck, sleeveTop: t.sheetFromSleeveTop, pieceTop: t.sheetFromPieceTop }[f.kind], { mm: top }),
          ctr === 0 ? t.sheetCentred : fmt(t.sheetFromCentre, { mm: Math.abs(ctr), side: ctr < 0 ? t.toLeft : t.toRight }),
        ]
        if (Math.round(f.item.angle) !== 0) parts.push(`${Math.round(f.item.angle)}°`)
        if (f.item.effect) parts.push(effectName[f.item.effect.mode].toLowerCase())
        return `${pieceName(piece)}: ${parts.join(', ')}`
      },
      filesLine: fmt(n === 1 ? t.sheetFilesOne : t.sheetFilesMany, { n }),
      dateLine: now.toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' }),
      noPrints: t.sheetNoPrints,
      qrTitle: t.qrTitle,
    }
  }

  return (
    <section className="card">
      <h2 className="card-title">{t.exportSection}</h2>
      <div className="order-form">
        <label className="field">
          <span className="field-label">{t.orderNumberLabel}</span>
          <input
            className="text-input"
            type="text"
            autoComplete="off"
            placeholder={t.orderNumberPlaceholder}
            value={order.number}
            maxLength={30}
            onChange={(e) => changeOrder({ number: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">{t.orderClientLabel}</span>
          <input
            className="text-input"
            type="text"
            autoComplete="off"
            placeholder={t.orderClientPlaceholder}
            value={order.client}
            maxLength={30}
            onChange={(e) => changeOrder({ client: e.target.value })}
          />
        </label>
      </div>
      <div className="field">
        <div className="field-head">
          <span className="field-label">{t.exportPrintFiles}</span>
          <button
            type="button"
            className="icon-button info-button"
            aria-expanded={info}
            aria-label={t.exportInfo}
            title={t.exportInfo}
            onClick={() => setInfo((v) => !v)}
          >
            <InfoIcon />
          </button>
        </div>
        {info && (
          <div className="export-info">
            <p><b>{t.exportZip}.</b> {t.exportZipHint}</p>
            <p><b>{t.exportPiece}.</b> {t.exportHint}</p>
            <p><b>{t.exportMockup}.</b> {t.exportMockupHint}{cloudEnabled() && <> {t.qrHint}</>}</p>
            <p><b>{t.exportSpec}.</b> {t.exportSpecHint}</p>
            <p><b>{t.shareButton}.</b> {t.shareHint}</p>
            <p>{t.orderHint}</p>
          </div>
        )}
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
            <button type="button" className="button button-primary" data-tour="zip" disabled={busy !== null} onClick={exportZip}>
              {busy === 'zip' ? t.exportBusy : t.exportZip}
            </button>
            {pieces.length > 1 && (
              <button type="button" className="button" disabled={busy !== null} onClick={exportAll}>
                {busy === 'all' ? t.exportBusy : t.exportAll}
              </button>
            )}
            {hasProblems && <span className="field-error">{t.exportZoneWarning}</span>}
          </>
        )}
        {hiddenCount > 0 && <span className="field-error">{fmt(t.exportHiddenWarning, { n: hiddenCount })}</span>}
      </div>
      <button type="button" className="button" data-tour="mockup" disabled={busy !== null} onClick={exportMockup}>
        {busy === 'mockup' ? t.exportBusy : t.exportMockup}
      </button>
      {pieces.length > 0 && (
        <button type="button" className="button" disabled={busy !== null} onClick={exportSpec}>
          {busy === 'spec' ? t.exportBusy : t.exportSpec}
        </button>
      )}
      <button type="button" className="button share-button" disabled={busy !== null} onClick={share}>
        <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
          {/* «поделиться»: три точки, соединённые линиями */}
          <path d="M6.5 9 13 5.5M6.5 11 13 14.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="5" cy="10" r="2.5" fill="currentColor" />
          <circle cx="15" cy="4.5" r="2.5" fill="currentColor" />
          <circle cx="15" cy="15.5" r="2.5" fill="currentColor" />
        </svg>
        {busy === 'share' ? t.exportBusy : shareReady ? t.shareSend : t.shareButton}
      </button>
      {shareNote && <span className="field-hint keep-hint">{shareNote}</span>}
      {error && <span className="field-error">{error}</span>}
    </section>
  )
}
