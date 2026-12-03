import { useSyncExternalStore } from 'react'
import { emptyDraft, type SpecDraft } from '../../../../shared/spec/draft'
import { toYaml } from '../../../../shared/spec/toYaml'
import { documentStore } from '../../lib/document-state'

/** Two updates with one coalescing key within this time are one undo step. */
const COALESCE_MS = 1000

export interface SpecState {
  draft: SpecDraft
  undoDepth: number
  redoDepth: number
  /** The locations whose field has lost the focus. */
  touched: ReadonlySet<string>
  /** Whether every error shows, as after Generate has run once and in a document opened from a file. */
  showAll: boolean
  /** Counts the documents opened; the form starts its own state anew when it changes. */
  opened: number
}

let clock: () => number = Date.now
let undoStack: SpecDraft[] = []
let redoStack: SpecDraft[] = []
let lastKey: string | null = null
let lastAt = 0
let state: SpecState = { draft: emptyDraft(), undoDepth: 0, redoDepth: 0, touched: new Set(), showAll: false, opened: 0 }
const listeners = new Set<() => void>()

function publish(patch: Partial<SpecState>): void {
  state = { ...state, ...patch, undoDepth: undoStack.length, redoDepth: redoStack.length }
  documentStore.setHistory(state.undoDepth, state.redoDepth)
  listeners.forEach((listener) => listener())
}

function change(draft: SpecDraft): void {
  publish({ draft })
  documentStore.edit(toYaml(draft))
}

export const specStore = {
  get: (): SpecState => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  /** Sets the time source that decides coalescing. */
  setClock: (now: () => number) => {
    clock = now
  },
  /** Takes `next` as the draft; updates with one `coalesceKey` close in time share one undo step. */
  update: (next: SpecDraft, coalesceKey?: string) => {
    if (next === state.draft) return
    const now = clock()
    const merge = coalesceKey !== undefined && coalesceKey === lastKey && now - lastAt <= COALESCE_MS && undoStack.length > 0
    if (!merge) undoStack = [...undoStack, state.draft]
    redoStack = []
    lastKey = coalesceKey ?? null
    lastAt = now
    change(next)
  },
  undo: () => {
    const previous = undoStack[undoStack.length - 1]
    if (previous === undefined) return
    redoStack = [...redoStack, state.draft]
    undoStack = undoStack.slice(0, -1)
    lastKey = null
    change(previous)
  },
  redo: () => {
    const following = redoStack[redoStack.length - 1]
    if (following === undefined) return
    undoStack = [...undoStack, state.draft]
    redoStack = redoStack.slice(0, -1)
    lastKey = null
    change(following)
  },
  /** Opens `draft` with empty stacks and no touched field; the document's unchanged flag stays with the caller. */
  replace: (draft: SpecDraft, options: { showAll: boolean }) => {
    undoStack = []
    redoStack = []
    lastKey = null
    publish({ draft, touched: new Set(), showAll: options.showAll, opened: state.opened + 1 })
  },
  touch: (location: string) => {
    if (state.touched.has(location)) return
    publish({ touched: new Set([...state.touched, location]) })
  },
  untouch: (location: string) => {
    if (!state.touched.has(location)) return
    publish({ touched: new Set([...state.touched].filter((entry) => entry !== location)) })
  },
  revealAll: () => {
    if (!state.showAll) publish({ showAll: true })
  }
}

export function useSpec(): SpecState {
  return useSyncExternalStore(specStore.subscribe, specStore.get)
}
