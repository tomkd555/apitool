import { useSyncExternalStore } from 'react'
import { CATEGORIES, type Category } from './ownership'

const asked = new URLSearchParams(globalThis.location?.search ?? '').get('category')
/** The category a document starts at: the first one, or the one the query names for a capture. */
export const START_CATEGORY: Category = CATEGORIES.find((category) => category === asked) ?? 'basic'

let current: Category = START_CATEGORY
const listeners = new Set<() => void>()

/** The category the form shows. */
export const categoryStore = {
  get: (): Category => current,
  set: (next: Category) => {
    if (next === current) return
    current = next
    listeners.forEach((listener) => listener())
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
}

export function useCategory(): Category {
  return useSyncExternalStore(categoryStore.subscribe, categoryStore.get)
}
