import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { LANGUAGE_SETTINGS, type LanguageSetting } from '../../shared/api'

export interface StoredSettings {
  language: LanguageSetting
}

export interface SettingsStore {
  /** The stored settings; `system` for the language when the file is missing, unreadable or holds another value. */
  load(): StoredSettings
  /** Writes the language to a temporary file beside the settings file and renames it over the old one; false when that fails. */
  setLanguage(language: LanguageSetting): boolean
}

const isLanguageSetting = (value: unknown): value is LanguageSetting =>
  typeof value === 'string' && (LANGUAGE_SETTINGS as readonly string[]).includes(value)

/** A store for the settings file at `file`; it reads the file at each `load`, so a change shows at once. */
export function createSettingsStore(file: string): SettingsStore {
  return {
    load() {
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
        const language = typeof parsed === 'object' && parsed !== null ? (parsed as { language?: unknown }).language : undefined
        return { language: isLanguageSetting(language) ? language : 'system' }
      } catch {
        return { language: 'system' }
      }
    },
    setLanguage(language) {
      const temporary = `${file}.tmp`
      try {
        writeFileSync(temporary, JSON.stringify({ language }), 'utf8')
        renameSync(temporary, file)
        return true
      } catch {
        rmSync(temporary, { force: true })
        return false
      }
    }
  }
}
