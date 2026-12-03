import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { check, type CheckError } from '../../../../shared/spec/check'
import type { SpecDraft } from '../../../../shared/spec/draft'
import { categoryStore } from './category'
import { CATEGORIES, categoryOf, shownErrors, type Category } from './ownership'
import { useSpec } from './store'

export { isWithin, ownerOf, shownErrors } from './ownership'

type Kind = 'field' | 'block'

type Counts = Record<Category, number>

interface ErrorsContextValue {
  register: (kind: Kind, location: string) => () => void
  shown: ReadonlyMap<string, string[]>
  /** The number of errors each category shows. */
  counts: Counts
}

const NONE: string[] = []
const noCounts = (): Counts => ({ basic: 0, input: 0, rules: 0, output: 0 })
const ErrorsContext = createContext<ErrorsContextValue>({ register: () => () => {}, shown: new Map(), counts: noCounts() })

let checked: { draft: SpecDraft; errors: CheckError[] } | null = null

/** The errors of `check`, computed once per draft. */
export function errorsOf(draft: SpecDraft): CheckError[] {
  if (checked?.draft !== draft) checked = { draft, errors: check(draft) }
  return checked.errors
}

let shownCount = 0
const countListeners = new Set<() => void>()

function setShownCount(next: number): void {
  if (next === shownCount) return
  shownCount = next
  countListeners.forEach((listener) => listener())
}

/** The number of errors the form shows now; the status bar prints it. */
export function useShownCount(): number {
  return useSyncExternalStore(
    (listener) => {
      countListeners.add(listener)
      return () => {
        countListeners.delete(listener)
      }
    },
    () => shownCount
  )
}

/**
 * Moves the focus to the first field in error, or to the first message of a block, once the errors are on the page.
 * The form shows the category that holds it first.
 */
export function focusFirstError(): void {
  requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(
      '[data-region="document"] [aria-invalid="true"], [data-region="document"] [data-block-error]'
    )
    if (!target) return
    const category = target.closest<HTMLElement>('[data-category]')?.dataset.category
    if (category === undefined || category === categoryStore.get()) {
      target.focus()
      return
    }
    if ((CATEGORIES as readonly string[]).includes(category)) categoryStore.set(category as Category)
    requestAnimationFrame(() => target.focus())
  })
}

/** Runs `check` on the open draft once per draft and hands each error to the field or block that owns it. */
export function ErrorsProvider({ children }: { children: ReactNode }) {
  const { draft, touched, showAll } = useSpec()
  const deferred = useDeferredValue(draft)
  const registry = useRef({ field: new Map<string, number>(), block: new Map<string, number>() })
  const [version, setVersion] = useState(0)

  const register = useCallback((kind: Kind, location: string) => {
    const counts = registry.current[kind]
    counts.set(location, (counts.get(location) ?? 0) + 1)
    setVersion((now) => now + 1)
    return () => {
      const left = (counts.get(location) ?? 1) - 1
      if (left > 0) counts.set(location, left)
      else counts.delete(location)
      setVersion((now) => now + 1)
    }
  }, [])

  const resolved = useMemo(
    () => shownErrors(errorsOf(deferred), registry.current.field.keys(), registry.current.block.keys(), touched, showAll),
    // The registry is a ref; `version` stands for its contents.
    [deferred, touched, showAll, version]
  )
  const value = useMemo(() => {
    const shown = new Map<string, string[]>()
    const counts = noCounts()
    for (const { owner, message } of resolved) {
      const key = `${owner.kind}:${owner.location}`
      shown.set(key, [...(shown.get(key) ?? []), message])
      const category = categoryOf(owner.location)
      if (category) counts[category] += 1
    }
    return { register, shown, counts }
  }, [register, resolved])

  useEffect(() => {
    setShownCount(resolved.length)
  }, [resolved])
  useEffect(() => () => setShownCount(0), [])

  return <ErrorsContext.Provider value={value}>{children}</ErrorsContext.Provider>
}

function useShown(kind: Kind, location: string): string[] {
  const { register, shown } = useContext(ErrorsContext)
  useLayoutEffect(() => register(kind, location), [register, kind, location])
  return shown.get(`${kind}:${location}`) ?? NONE
}

/** The number of errors each category shows; the list at the left of the form prints them. */
export function useCategoryErrors(): Counts {
  return useContext(ErrorsContext).counts
}

/** Registers a field at `location` and returns the messages it shows. */
export function useFieldErrors(location: string): string[] {
  return useShown('field', location)
}

/** Registers a block at `location` and returns the messages it shows at its head. */
export function useBlockErrors(location: string): string[] {
  return useShown('block', location)
}
