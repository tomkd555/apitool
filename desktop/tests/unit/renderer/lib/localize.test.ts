import { describe, expect, it } from 'vitest'
import { en } from '../../../../src/renderer/src/i18n/en'
import { ja } from '../../../../src/renderer/src/i18n/ja'
import { tooltipText, type CommandSpec } from '../../../../src/renderer/src/lib/commands'
import { localizeCommands, localizeWindow } from '../../../../src/renderer/src/lib/localize'
import { WINDOW_SPEC } from '../../../../src/shared/window-spec'

type Strings = typeof ja

const spec = (id: string, place: CommandSpec['place'], tab: string, group: string, label: string, keys: string, enabledWhen: string): CommandSpec => ({
  id,
  place,
  tab,
  group,
  label,
  size: '',
  action: id,
  keys,
  keytip: 'A',
  enabledWhen
})

// The commands of the brief's command set that the cases below read.
const COMMAND_SET: CommandSpec[] = [
  spec('save', 'quick-access', '', '', '上書き保存', 'Ctrl+S', 'always'),
  spec('undo', 'quick-access', '', '', '元に戻す', 'Ctrl+Z', '元に戻せる操作がある'),
  spec('redo', 'quick-access', '', '', 'やり直し', 'Ctrl+Y', 'やり直せる操作がある'),
  spec('back', 'file-view', '', '', '戻る', 'none', 'always'),
  spec('save-as', 'file-view', '', '', '名前を付けて保存', 'F12', 'always'),
  spec('app-03', 'file-view', '', '', 'オプション', 'none', 'always'),
  spec('paste', 'ribbon', 'ホーム', 'クリップボード', '貼り付け', 'Ctrl+V', 'always'),
  spec('cut', 'ribbon', 'ホーム', 'クリップボード', '切り取り', 'Ctrl+X', '文書内で範囲を選択している'),
  spec('app-01', 'ribbon', 'ホーム', '生成', '生成', 'none', 'always'),
  spec('app-02', 'ribbon', '表示', '表示', 'YAML', 'none', 'always')
]

const localized = (strings: Strings, id: string, place: CommandSpec['place'] = 'ribbon'): CommandSpec => {
  const found = localizeCommands(COMMAND_SET, strings).find((entry) => entry.id === id && entry.place === place)
  if (!found) throw new Error(`no command ${id}`)
  return found
}

describe('localizeCommands', () => {
  it.each([
    { name: 'cut_label', id: 'cut', field: 'label', expected: en.words.切り取り },
    { name: 'cut_tab', id: 'cut', field: 'tab', expected: en.words.ホーム },
    { name: 'cut_group', id: 'cut', field: 'group', expected: en.words.クリップボード },
    { name: 'cut_condition', id: 'cut', field: 'enabledWhen', expected: en.words.文書内で範囲を選択している },
    { name: 'generate_group', id: 'app-01', field: 'group', expected: en.words.生成 },
    { name: 'yaml_group', id: 'app-02', field: 'group', expected: en.words.表示 },
    { name: 'yaml_label', id: 'app-02', field: 'label', expected: 'YAML' },
    { name: 'paste_always', id: 'paste', field: 'enabledWhen', expected: 'always' },
    { name: 'paste_keys', id: 'paste', field: 'keys', expected: 'Ctrl+V' }
  ])('returns $expected in English for $name', ({ id, field, expected }) => {
    expect(localized(en, id)[field as keyof CommandSpec]).toBe(expected)
  })

  it.each([
    { name: 'save_as', id: 'save-as', place: 'file-view' as const, expected: en.words.名前を付けて保存 },
    { name: 'options', id: 'app-03', place: 'file-view' as const, expected: en.words.オプション },
    { name: 'back', id: 'back', place: 'file-view' as const, expected: en.words.戻る },
    { name: 'undo_quick_access', id: 'undo', place: 'quick-access' as const, expected: en.words.元に戻す },
    { name: 'redo_quick_access', id: 'redo', place: 'quick-access' as const, expected: en.words.やり直し },
    { name: 'save_quick_access', id: 'save', place: 'quick-access' as const, expected: en.words.上書き保存 }
  ])('returns the English label $expected for $name', ({ id, place, expected }) => {
    expect(localized(en, id, place).label).toBe(expected)
  })

  it('returns the command set unchanged in Japanese', () => {
    expect(localizeCommands(COMMAND_SET, ja)).toEqual(COMMAND_SET)
  })
})

describe('localizeWindow', () => {
  it.each([
    { name: 'tabs', pick: (spec: typeof WINDOW_SPEC) => spec.tabs.map((tab) => tab.name), expected: [en.words.ホーム, en.words.表示] },
    { name: 'tab_key_tips', pick: (spec: typeof WINDOW_SPEC) => spec.tabs.map((tab) => tab.keytip), expected: ['H', 'W'] },
    { name: 'collapse', pick: (spec: typeof WINDOW_SPEC) => spec.collapse, expected: [en.words.クリップボード, en.words.生成] },
    { name: 'status_bar', pick: (spec: typeof WINDOW_SPEC) => spec.statusBar, expected: WINDOW_SPEC.statusBar },
    { name: 'title', pick: (spec: typeof WINDOW_SPEC) => spec.title, expected: '{file} - apitool' },
    {
      name: 'close_prompt',
      pick: (spec: typeof WINDOW_SPEC) => spec.closePrompt,
      expected: { sentence: en.savePrompt.sentence, buttons: [en.savePrompt.save, en.savePrompt.discard, en.savePrompt.cancel] }
    }
  ])('returns $name in English', ({ pick, expected }) => {
    expect(pick(localizeWindow(WINDOW_SPEC, en))).toEqual(expected)
  })

  it('returns the window spec unchanged in Japanese', () => {
    expect(localizeWindow(WINDOW_SPEC, ja)).toEqual(WINDOW_SPEC)
  })
})

describe('tooltipText', () => {
  it.each([
    { name: 'ja_enabled', strings: ja, spec: localized(ja, 'cut'), enabled: true, expected: `${ja.words.切り取り} (Ctrl+X)` },
    { name: 'ja_disabled', strings: ja, spec: localized(ja, 'cut'), enabled: false, expected: ja.tooltipUnavailable(`${ja.words.切り取り} (Ctrl+X)`, ja.words.文書内で範囲を選択している) },
    { name: 'en_enabled', strings: en, spec: localized(en, 'cut'), enabled: true, expected: `${en.words.切り取り} (Ctrl+X)` },
    {
      name: 'en_disabled',
      strings: en,
      spec: localized(en, 'cut'),
      enabled: false,
      expected: en.tooltipUnavailable(`${en.words.切り取り} (Ctrl+X)`, en.words.文書内で範囲を選択している)
    },
    { name: 'always_disabled', strings: en, spec: localized(en, 'paste'), enabled: false, expected: `${en.words.貼り付け} (Ctrl+V)` },
    { name: 'no_keys', strings: en, spec: localized(en, 'app-01'), enabled: true, expected: en.words.生成 }
  ])('returns $expected for $name', ({ strings, spec, enabled, expected }) => {
    expect(tooltipText(spec, enabled, strings)).toBe(expected)
  })
})
