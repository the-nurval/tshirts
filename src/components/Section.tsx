import { useId, useState, type ReactNode } from 'react'

const KEY = 'tshirt-sections-v1'
/** При первом входе открыты только эти разделы; дальше запоминаем, что человек открыл или свернул. */
const OPEN_BY_DEFAULT = new Set(['layers', 'size'])

function loadOpen(id: string): boolean {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>
    if (typeof all[id] === 'boolean') return all[id]
  } catch {
    /* повреждённые настройки — берём умолчание */
  }
  return OPEN_BY_DEFAULT.has(id)
}

function saveOpen(id: string, open: boolean) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>
    localStorage.setItem(KEY, JSON.stringify({ ...all, [id]: open }))
  } catch {
    /* хранилище недоступно — просто не запоминаем */
  }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Сворачиваемый раздел панели: треугольник смотрит вправо (свёрнут) или вниз (раскрыт), высота меняется плавно. */
export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  const bodyId = useId()
  const [open, setOpen] = useState(() => loadOpen(id))
  // Пока высота анимируется, содержимое обрезано; в раскрытом виде обрезку снимаем, чтобы не резать рамки фокуса
  const [settled, setSettled] = useState(open)

  const toggle = () => {
    const next = !open
    setOpen(next)
    setSettled(next && reducedMotion())
    saveOpen(id, next)
  }

  return (
    <div className={`section${open ? ' is-open' : ''}${settled ? ' is-settled' : ''}`}>
      <div className="section-headrow">
      <button type="button" className="section-head" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
        <svg className="section-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 2.5 8.5 6 4 9.5z" fill="currentColor" />
        </svg>
        <span>{title}</span>
      </button>
      {aside && open && <div className="section-aside">{aside}</div>}
      </div>
      <div
        className="section-body"
        id={bodyId}
        inert={!open}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && open) setSettled(true)
        }}
      >
        <div className="section-inner">
          <div className="section-content">{children}</div>
        </div>
      </div>
    </div>
  )
}
