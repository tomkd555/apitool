import type { LanguageSetting } from './api'

export type Language = 'ja' | 'en'

/**
 * The language the window shows.
 *
 * @param setting The reader's choice.
 * @param systemLocale The locale of the operating system's interface, such as `ja` or `en-US`.
 * @returns The chosen language; under `system`, Japanese for a Japanese locale and English for every other.
 */
export function resolveLanguage(setting: LanguageSetting, systemLocale: string): Language {
  if (setting !== 'system') return setting
  return systemLocale.toLowerCase().startsWith('ja') ? 'ja' : 'en'
}
