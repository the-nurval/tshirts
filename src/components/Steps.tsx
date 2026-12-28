import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import { STEPS, type Step } from '../editor/prefs'

export type View = 'pattern' | 'split' | '3d'

export function useStepName() {
  const t = useT()
  return (s: Step) => ({ garment: t.stepGarment, print: t.stepPrint, order: t.stepOrder })[s]
}

/** Шаги заказа сверху: все кликабельны; текущий выделен синим, пройденные — номером цветом текста. */
export function Stepper({ value, onChange }: { value: Step; onChange: (s: Step) => void }) {
  const t = useT()
  const name = useStepName()
  const current = STEPS.indexOf(value)
  return (
    <nav className="stepper" aria-label={t.stepsLabel} data-tour="steps">
      <ol>
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              className="step"
              aria-current={s === value ? 'step' : undefined}
              data-done={i < current || undefined}
              onClick={() => onChange(s)}
            >
              <span className="step-num" aria-hidden="true">{i + 1}</span>
              <span className="step-name">{name(s)}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** Что показывать: лекало, лекало и 3D рядом, или 3D. На телефоне «Вместе» нет — экран узкий. */
export function ViewSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  const t = useT()
  return (
    <div className="segmented view-switch" role="group" aria-label={t.viewSwitch}>
      {(['pattern', 'split', '3d'] as const).map((v) => (
        <button key={v} type="button" className={`segment view-${v}`} aria-pressed={v === value} onClick={() => onChange(v)}>
          {{ pattern: t.viewPattern, split: t.viewSplit, '3d': t.view3d }[v]}
        </button>
      ))}
    </div>
  )
}

/** Подтверждение «Новый заказ». */
export function NewOrderDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={ref} className="dialog dialog-small" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <h2 className="card-title">{t.newOrderTitle}</h2>
        <p className="dialog-text">{t.newOrderText}</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            {t.cancel}
          </button>
          <button type="button" className="button button-primary" onClick={onConfirm}>
            {t.newOrderConfirm}
          </button>
        </div>
      </div>
    </dialog>
  )
}
