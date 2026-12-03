import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../../../../src/renderer/src/i18n/en'
import { changeLanguage, languageStore, stringsOf } from '../../../../src/renderer/src/i18n'
import { ja } from '../../../../src/renderer/src/i18n/ja'
import type { Settings } from '../../../../src/shared/api'
import { resolveLanguage } from '../../../../src/shared/language'

type Tree = { [key: string]: unknown }

const pathsOf = (tree: Tree, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null ? pathsOf(value as Tree, `${prefix}${key}.`) : [`${prefix}${key}:${typeof value}`]
  )

describe('the strings', () => {
  it('hold the same keys, each of the same kind, in Japanese and in English', () => {
    expect(pathsOf(en)).toEqual(pathsOf(ja))
  })
})

describe('the function strings', () => {
  it.each([
    { name: 'ja_error_count', make: () => ja.errorsFound(3), values: ['3'] },
    { name: 'en_error_count', make: () => en.errorsFound(3), values: ['3'] },
    { name: 'en_one_error', make: () => en.errorsFound(1), values: ['1'] },
    { name: 'ja_item_count', make: () => ja.itemCount(12), values: ['12'] },
    { name: 'en_item_count', make: () => en.itemCount(12), values: ['12'] },
    { name: 'ja_error_status', make: () => ja.errorCount(0), values: ['0'] },
    { name: 'en_error_status', make: () => en.errorCount(0), values: ['0'] },
    { name: 'ja_remove_name', make: () => ja.form.removeName('abc'), values: ['abc'] },
    { name: 'en_remove_name', make: () => en.form.removeName('abc'), values: ['abc'] },
    { name: 'ja_tooltip', make: () => ja.tooltipUnavailable('abc', 'あああ'), values: ['abc', 'あああ'] },
    { name: 'en_tooltip', make: () => en.tooltipUnavailable('abc', 'abc'), values: ['abc'] },
    { name: 'ja_problem_at_line', make: () => ja.files.problemAtLine('abc', 7, 'あああ'), values: ['abc', '7', 'あああ'] },
    { name: 'en_problem_at_line', make: () => en.files.problemAtLine('abc', 7, 'abc'), values: ['abc', '7'] },
    { name: 'ja_problem_line', make: () => ja.files.problemLine(3, 'あああ'), values: ['3', 'あああ'] },
    { name: 'en_problem_line', make: () => en.files.problemLine(3, 'abc'), values: ['3', 'abc'] },
    { name: 'ja_read_failed', make: () => ja.files.readFailed('abc', 'EPERM'), values: ['abc', 'EPERM'] },
    { name: 'en_read_failed', make: () => en.files.readFailed('abc', 'EPERM'), values: ['abc', 'EPERM'] },
    { name: 'ja_write_failed', make: () => ja.files.writeFailed('abc', 'EBUSY'), values: ['abc', 'EBUSY'] },
    { name: 'en_write_failed', make: () => en.files.writeFailed('abc', 'EBUSY'), values: ['abc', 'EBUSY'] }
  ])('holds $values for $name', ({ make, values }) => {
    const text = make()
    expect(values.filter((value) => !text.includes(value))).toEqual([])
  })

  it('returns a form of its own for one error in English', () => {
    expect(en.errorsFound(1)).not.toBe(en.errorsFound(3).replace('3', '1'))
  })
})

describe('resolveLanguage', () => {
  it.each([
    { name: 'system_ja', setting: 'system' as const, locale: 'ja', expected: 'ja' },
    { name: 'system_ja_jp', setting: 'system' as const, locale: 'ja-JP', expected: 'ja' },
    { name: 'system_en_us', setting: 'system' as const, locale: 'en-US', expected: 'en' },
    { name: 'system_fr', setting: 'system' as const, locale: 'fr', expected: 'en' },
    { name: 'ja_on_english_system', setting: 'ja' as const, locale: 'en-US', expected: 'ja' },
    { name: 'en_on_japanese_system', setting: 'en' as const, locale: 'ja', expected: 'en' }
  ])('returns $expected for $name', ({ setting, locale, expected }) => {
    expect(resolveLanguage(setting, locale)).toBe(expected)
  })
})

describe('languageStore.start', () => {
  afterEach(() => languageStore.apply('ja'))

  it.each([
    { name: 'ja_setting', settings: { language: 'ja', systemLocale: 'en-US' }, search: '', expected: 'ja' },
    { name: 'en_setting', settings: { language: 'en', systemLocale: 'ja' }, search: '', expected: 'en' },
    { name: 'system_on_japanese', settings: { language: 'system', systemLocale: 'ja' }, search: '', expected: 'ja' },
    { name: 'system_on_french', settings: { language: 'system', systemLocale: 'fr' }, search: '', expected: 'en' },
    { name: 'query_en_over_ja_setting', settings: { language: 'ja', systemLocale: 'ja' }, search: '?doc=sample&lang=en', expected: 'en' },
    { name: 'query_ja_over_en_setting', settings: { language: 'en', systemLocale: 'en' }, search: '?lang=ja', expected: 'ja' },
    { name: 'query_other_value', settings: { language: 'en', systemLocale: 'ja' }, search: '?lang=fr', expected: 'en' }
  ])('shows $expected for $name', async ({ settings, search, expected }) => {
    await languageStore.start(async () => settings as Settings, search)
    expect(languageStore.get()).toBe(expected)
  })
})

describe('languageStore.apply', () => {
  afterEach(() => languageStore.apply('ja'))

  it.each([
    { name: 'en', setting: 'en' as const, expected: 'en' },
    { name: 'ja', setting: 'ja' as const, expected: 'ja' }
  ])('shows $expected after a change to $name and keeps the setting', ({ setting, expected }) => {
    languageStore.apply(setting)
    expect(languageStore.get()).toBe(expected)
    expect(languageStore.getSetting()).toBe(setting)
  })

  it('notifies a listener of the change', () => {
    let calls = 0
    const off = languageStore.subscribe(() => calls++)
    languageStore.apply('en')
    off()
    expect(calls).toBe(1)
  })
})

describe('changeLanguage', () => {
  afterEach(() => languageStore.apply('ja'))

  it.each([
    { name: 'stored', save: async () => true, expected: { saved: true, language: 'en', setting: 'en' } },
    { name: 'not_stored', save: async () => false, expected: { saved: false, language: 'ja', setting: 'ja' } },
    { name: 'store_rejects', save: () => Promise.reject(new Error('abc')), expected: { saved: false, language: 'ja', setting: 'ja' } }
  ])('returns $expected.saved and shows $expected.language for $name', async ({ save, expected }) => {
    languageStore.apply('ja')

    const saved = await changeLanguage('en', save)

    expect({ saved, language: languageStore.get(), setting: languageStore.getSetting() }).toEqual(expected)
  })
})

describe('stringsOf', () => {
  it.each([
    { name: 'ja', language: 'ja' as const, expected: ja },
    { name: 'en', language: 'en' as const, expected: en }
  ])('returns the $name strings', ({ language, expected }) => {
    expect(stringsOf(language)).toBe(expected)
  })
})
