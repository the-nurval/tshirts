import { designReducer, type Design, type DesignAction } from './design'

/** Сколько шагов назад помним. */
export const HISTORY_LIMIT = 50
/** Правки одного принта подряд (стрелки, ползунки) в пределах этого времени — один шаг отмены. */
const COALESCE_MS = 1500

export interface History {
  past: Design[]
  present: Design
  future: Design[]
  /** Состояние до начала жеста (перетаскивание, масштаб, поворот), пока жест не закончен. */
  gestureStart: Design | null
  /** Ключ и время последней правки — для склейки серии мелких правок в один шаг. */
  last: { key: string; at: number } | null
}

export type HistoryAction =
  /** Обычная правка. gesture — промежуточный шаг жеста; coalesce — ключ склейки серии правок. */
  | { type: 'do'; action: DesignAction; gesture?: boolean; coalesce?: string; at?: number }
  /** Жест закончен — записываем его одним шагом. */
  | { type: 'commit' }
  | { type: 'undo' }
  | { type: 'redo' }
  /** Пересчёт всей истории (смена футболки): сама смена шагом не считается. */
  | { type: 'map'; fn: (d: Design) => Design }
  /** Новый заказ: всё с чистого листа, отменить нельзя. */
  | { type: 'reset'; present: Design }

export function initHistory(present: Design): History {
  return { past: [], present, future: [], gestureStart: null, last: null }
}

function push(past: Design[], d: Design) {
  const next = [...past, d]
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next
}

export function historyReducer(h: History, a: HistoryAction): History {
  switch (a.type) {
    case 'do': {
      const present = designReducer(h.present, a.action)
      if (present === h.present) return h
      if (a.gesture) return { ...h, present, gestureStart: h.gestureStart ?? h.present, last: null }
      const at = a.at ?? 0
      const merge = a.coalesce && h.last && h.last.key === a.coalesce && at - h.last.at < COALESCE_MS
      return {
        past: merge ? h.past : push(h.past, h.gestureStart ?? h.present),
        present,
        future: [],
        gestureStart: null,
        last: a.coalesce ? { key: a.coalesce, at } : null,
      }
    }
    case 'commit':
      if (!h.gestureStart) return h
      if (h.gestureStart === h.present) return { ...h, gestureStart: null }
      return { ...h, past: push(h.past, h.gestureStart), future: [], gestureStart: null, last: null }
    case 'undo': {
      const base = h.gestureStart ? { ...h, past: push(h.past, h.gestureStart), gestureStart: null } : h
      if (!base.past.length) return base
      return {
        past: base.past.slice(0, -1),
        present: base.past[base.past.length - 1],
        future: [base.present, ...base.future],
        gestureStart: null,
        last: null,
      }
    }
    case 'redo': {
      if (!h.future.length || h.gestureStart) return h
      return { past: push(h.past, h.present), present: h.future[0], future: h.future.slice(1), gestureStart: null, last: null }
    }
    case 'reset':
      return initHistory(a.present)
    case 'map':
      return {
        past: h.past.map(a.fn),
        present: a.fn(h.present),
        future: h.future.map(a.fn),
        gestureStart: h.gestureStart && a.fn(h.gestureStart),
        last: null,
      }
  }
}
