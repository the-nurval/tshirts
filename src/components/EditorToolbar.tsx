import { useT } from '../i18n'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const MOD_KEY = isMac ? '⌘' : 'Ctrl'

function Icon({ flip }: { flip?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M7 4 3 8l4 4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.5 8H12a5 5 0 0 1 0 10H9" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

/** Кнопки поверх выкройки: отмена, повтор, список горячих клавиш (последняя — только там, где есть клавиатура). */
export function EditorToolbar({ canUndo, canRedo, onUndo, onRedo, onShortcuts }: {
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onShortcuts: () => void
}) {
  const t = useT()
  return (
    <div className="editor-toolbar">
      <button type="button" className="icon-button" onClick={onUndo} disabled={!canUndo} aria-label={t.undo} title={`${t.undo} (${MOD_KEY}+Z)`}>
        <Icon />
      </button>
      <button type="button" className="icon-button" onClick={onRedo} disabled={!canRedo} aria-label={t.redo} title={`${t.redo} (${MOD_KEY}+Shift+Z)`}>
        <Icon flip />
      </button>
      <button type="button" className="icon-button only-keyboard" onClick={onShortcuts} aria-label={t.shortcutsTitle} title={`${t.shortcutsTitle} (?)`}>
        <span aria-hidden="true" className="icon-text">?</span>
      </button>
    </div>
  )
}
