import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import { MOD_KEY } from './EditorToolbar'

/** Шпаргалка по горячим клавишам. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  const rows: [string, string][] = [
    [`${MOD_KEY}+Z`, t.keyUndo],
    [`${MOD_KEY}+Shift+Z, ${MOD_KEY}+Y`, t.keyRedo],
    [`${MOD_KEY}+C, ${MOD_KEY}+V`, t.keyCopyPaste],
    [`${MOD_KEY}+D`, t.keyDuplicate],
    ['Delete', t.keyDelete],
    ['← ↑ → ↓', t.keyNudge],
    ['Shift + ← ↑ → ↓', t.keyNudgeBig],
    [t.keyShiftDragKeys, t.keyShiftDrag],
    [t.keyShiftRotateKeys, t.keyShiftRotate],
    [t.keyShiftScaleKeys, t.keyShiftScale],
    [t.keyAltScaleKeys, t.keyAltScale],
    [t.keyNoSnapKeys.replace('{mod}', MOD_KEY), t.keyNoSnap],
    ['Tab, Shift+Tab', t.keyTab],
    ['Esc', t.keyEsc],
    ['?', t.keyHelp],
  ]
  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 className="card-title">{t.shortcutsTitle}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t.close}>
            <span aria-hidden="true" className="icon-text">×</span>
          </button>
        </div>
        <table className="shortcuts">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td><kbd>{k}</kbd></td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </dialog>
  )
}
