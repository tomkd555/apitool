import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LanguageSetting } from '../../../../src/shared/api'
import { createSettingsStore } from '../../../../src/main/settings/settingsStore'

let folder: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'settings-'))
})

afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

describe('createSettingsStore load', () => {
  it.each([
    ['missing_file', undefined, 'system'],
    ['system_value', '{"language":"system"}', 'system'],
    ['ja_value', '{"language":"ja"}', 'ja'],
    ['en_value', '{"language":"en"}', 'en'],
    ['other_value', '{"language":"fr"}', 'system'],
    ['non_string_value', '{"language":5}', 'system'],
    ['no_language_key', '{"あああ":"ja"}', 'system'],
    ['json_null', 'null', 'system'],
    ['not_json', 'あああ', 'system']
  ] as const)('returns %s', (_id, content, expected) => {
    const file = join(folder, 'settings.json')
    if (content !== undefined) writeFileSync(file, content, 'utf8')

    expect(createSettingsStore(file).load()).toEqual({ language: expected })
  })
})

describe('createSettingsStore setLanguage', () => {
  it.each([
    ['system', 'system'],
    ['ja', 'ja'],
    ['en', 'en']
  ] as const)('stores %s and load returns it', (_id, language: LanguageSetting) => {
    const file = join(folder, 'settings.json')
    const store = createSettingsStore(file)

    expect(store.setLanguage(language)).toBe(true)
    expect(store.load()).toEqual({ language })
    expect(readdirSync(folder)).toEqual(['settings.json'])
  })

  it('replaces the language of an earlier write', () => {
    const store = createSettingsStore(join(folder, 'settings.json'))
    store.setLanguage('ja')

    store.setLanguage('en')

    expect(store.load()).toEqual({ language: 'en' })
  })

  it('leaves no temporary file when the settings file cannot be replaced', () => {
    const file = join(folder, 'settings.json')
    mkdirSync(file)

    expect(createSettingsStore(file).setLanguage('ja')).toBe(false)
    expect(readdirSync(folder)).toEqual(['settings.json'])
  })

  it('returns false when the folder does not exist', () => {
    const store = createSettingsStore(join(folder, 'abc', 'settings.json'))

    expect(store.setLanguage('ja')).toBe(false)
    expect(store.load()).toEqual({ language: 'system' })
  })
})
