import { useSyncExternalStore } from 'react'
import type { LanguageSetting, Settings } from '../../../shared/api'
import { resolveLanguage, type Language } from '../../../shared/language'
import { getApi } from '../features/generate/host'
import { en } from './en'
import { ja, type Strings } from './ja'

export type { Strings }

const TABLE: Record<Language, Strings> = { ja, en }

let current: { setting: LanguageSetting; systemLocale: string; language: Language } = {
  setting: 'system',
  systemLocale: 'ja',
  language: 'ja'
}
const listeners = new Set<() => void>()

function set(setting: LanguageSetting, systemLocale: string, language: Language): void {
  current = { setting, systemLocale, language }
  if (typeof document !== 'undefined') document.documentElement.lang = language
  listeners.forEach((listener) => listener())
}

/** The language the window shows: the stored setting resolved against the system locale. */
export const languageStore = {
  get: (): Language => current.language,
  getSetting: (): LanguageSetting => current.setting,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  /**
   * Reads the stored setting before the first render. A `lang=ja|en` query shows that language for a capture;
   * where the setting cannot be read, the system locale of the browser decides.
   */
  start: async (
    read: () => Promise<Settings> = () => getApi().getSettings(),
    search: string = typeof window === 'undefined' ? '' : window.location.search
  ): Promise<void> => {
    let settings: Settings
    try {
      settings = await read()
    } catch {
      settings = { language: 'system', systemLocale: typeof navigator === 'undefined' ? 'en' : navigator.language }
    }
    const asked = new URLSearchParams(search).get('lang')
    const language = asked === 'ja' || asked === 'en' ? asked : resolveLanguage(settings.language, settings.systemLocale)
    set(settings.language, settings.systemLocale, language)
  },
  /** Shows the language of a setting the main process has stored. */
  apply: (setting: LanguageSetting): void => set(setting, current.systemLocale, resolveLanguage(setting, current.systemLocale))
}

/**
 * Stores a display language, then shows it.
 *
 * @param save Stores the setting; `window.api.setLanguage` unless a test passes another.
 * @returns false when the setting could not be stored; the window then keeps its language.
 */
export async function changeLanguage(
  setting: LanguageSetting,
  save: (setting: LanguageSetting) => Promise<boolean> = (next) => getApi().setLanguage(next)
): Promise<boolean> {
  const saved = await save(setting).catch(() => false)
  if (saved) languageStore.apply(setting)
  return saved
}

export function stringsOf(language: Language): Strings {
  return TABLE[language]
}

export function useLanguage(): Language {
  return useSyncExternalStore(languageStore.subscribe, languageStore.get)
}

export function useLanguageSetting(): LanguageSetting {
  return useSyncExternalStore(languageStore.subscribe, languageStore.getSetting)
}

export function useStrings(): Strings {
  return TABLE[useLanguage()]
}
