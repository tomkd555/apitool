/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openFile, problemLine, problemMessage, saveFile, showNew, showOpened } from '../../../../../src/renderer/src/features/files/open'
import { en } from '../../../../../src/renderer/src/i18n/en'
import { ja } from '../../../../../src/renderer/src/i18n/ja'
import { specStore } from '../../../../../src/renderer/src/features/spec/store'
import { documentStore } from '../../../../../src/renderer/src/lib/document-state'
import { emptyDraft, type SpecDraft } from '../../../../../src/shared/spec/draft'
import { fromYaml } from '../../../../../src/shared/spec/fromYaml'
import { toYaml } from '../../../../../src/shared/spec/toYaml'

const named = (endpoint: string): SpecDraft => ({ ...emptyDraft(), endpoint })

beforeEach(() => {
  documentStore.reset()
  specStore.replace(emptyDraft(), { showAll: false })
})

describe('problemLine', () => {
  it.each([
    {
      name: 'location_and_line',
      problem: { location: 'input.body.age.schema.minimum', line: 7, message: 'あああ' },
      expected: 'input.body.age.schema.minimum（7 行目）: あああ'
    },
    { name: 'location_without_line', problem: { location: 'rules[0].when.plan', message: 'あああ' }, expected: 'rules[0].when.plan: あああ' },
    { name: 'line_without_location', problem: { location: '', line: 3, message: 'あああ' }, expected: '3 行目: あああ' },
    { name: 'message_only', problem: { location: '', message: 'あああ' }, expected: 'あああ' }
  ])('returns the line of the open dialog for $name', ({ problem, expected }) => {
    expect(problemLine(problem, ja)).toBe(expected)
  })
})

describe('showOpened', () => {
  it('shows the file as the form writes it, with every error revealed and no unsaved change', () => {
    const draft = named('abc')
    showOpened('abc.yaml', 'C:/abc.yaml', draft)
    expect(documentStore.get()).toMatchObject({
      name: 'abc.yaml',
      path: 'C:/abc.yaml',
      content: toYaml(draft),
      dirty: false,
      undoDepth: 0,
      redoDepth: 0
    })
    expect(specStore.get()).toMatchObject({ draft, showAll: true, undoDepth: 0 })
  })

  it('opens the text of the pane as the same draft', () => {
    const draft = named('abc')
    showOpened('abc.yaml', 'C:/abc.yaml', draft)
    const read = fromYaml(documentStore.get().content)
    expect(read.ok && read.draft).toEqual(draft)
  })
})

describe('showNew', () => {
  it.each([
    { name: 'blank', draft: undefined, expected: emptyDraft() },
    { name: 'given_draft', draft: named('abc'), expected: named('abc') }
  ])('shows an unnamed unchanged document for $name', ({ draft, expected }) => {
    showNew(draft)
    expect(documentStore.get()).toMatchObject({ name: null, path: null, content: toYaml(expected), dirty: false })
    expect(specStore.get()).toMatchObject({ draft: expected, showAll: false })
  })
})

describe('problemLine in English', () => {
  it.each([
    {
      name: 'location_and_line',
      problem: { location: 'input.body.age.schema.minimum', line: 7, message: 'abc' },
      expected: 'input.body.age.schema.minimum (line 7): abc'
    },
    { name: 'location_without_line', problem: { location: 'rules[0].when.plan', message: 'abc' }, expected: 'rules[0].when.plan: abc' },
    { name: 'line_without_location', problem: { location: '', line: 3, message: 'abc' }, expected: 'Line 3: abc' },
    { name: 'message_only', problem: { location: '', message: 'abc' }, expected: 'abc' }
  ])('returns the line of the open dialog for $name', ({ problem, expected }) => {
    expect(problemLine(problem, en)).toBe(expected)
  })
})

describe('problemMessage', () => {
  it.each([
    {
      name: 'one_problem_in_japanese',
      strings: ja,
      problems: [{ location: 'path', line: 2, message: 'abc' }],
      expected: [{ text: 'path（2 行目）: ' }, { text: 'abc', english: true }]
    },
    {
      name: 'one_problem_in_english',
      strings: en,
      problems: [{ location: 'path', line: 2, message: 'abc' }],
      expected: [{ text: 'path (line 2): ' }, { text: 'abc', english: true }]
    },
    {
      name: 'two_problems_one_line_each',
      strings: en,
      problems: [
        { location: '', line: 1, message: 'abc' },
        { location: '', message: 'abc2' }
      ],
      expected: [{ text: 'Line 1: ' }, { text: 'abc', english: true }, { text: '\n' }, { text: 'abc2', english: true }]
    }
  ])('returns the dialog text of $name with the message marked as English', ({ strings, problems, expected }) => {
    expect(problemMessage(problems, strings)).toEqual(expected)
  })
})

const stubHost = (api: object): void => {
  vi.stubGlobal('window', { documentApi: api })
}

describe('saveFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    { name: 'text_changed_during_the_write', during: 'abc2', dirty: true },
    { name: 'text_unchanged', during: null, dirty: false }
  ])('keeps the new name and path and sets dirty for $name', async ({ during, dirty }) => {
    documentStore.load('abc.yaml', 'C:/abc.yaml', 'abc')
    documentStore.edit('abc1')
    stubHost({
      save: async () => {
        if (during !== null) documentStore.edit(during)
        return { name: 'xyz.yaml', path: 'C:/xyz.yaml' }
      }
    })
    const calls: string[] = []
    await saveFile(false, { fail: () => calls.push('fail'), notify: () => calls.push('notify'), strings: en })
    expect(documentStore.get()).toMatchObject({ name: 'xyz.yaml', path: 'C:/xyz.yaml', dirty })
    expect(calls).toEqual(['notify'])
  })

  it.each([
    { name: 'write_in_japanese', strings: ja, saveAs: false, operation: 'save', text: 'ファイルを書き込めませんでした: C:/abc.yaml（EPERM）。別の場所に保存してください。' },
    { name: 'write_in_english', strings: en, saveAs: true, operation: 'save-as', text: 'Could not write the file: C:/abc.yaml (EPERM). Save it to another location.' }
  ])('reports the failure of a $name and leaves the document changed', async ({ strings, saveAs, operation, text }) => {
    documentStore.load('abc.yaml', 'C:/abc.yaml', 'abc')
    documentStore.edit('abc1')
    const failure = { failed: 'EPERM', path: 'C:/abc.yaml' }
    stubHost({ save: async () => failure, saveAs: async () => failure })
    const calls: unknown[][] = []
    await saveFile(saveAs, { fail: (...args) => calls.push(args), notify: () => calls.push(['notify']), strings })
    expect(calls).toEqual([[text, operation]])
    expect(documentStore.get()).toMatchObject({ name: 'abc.yaml', path: 'C:/abc.yaml', content: 'abc1', dirty: true })
  })
})

describe('openFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    { name: 'read_in_japanese', strings: ja, text: 'ファイルを読み込めませんでした: C:/abc.yaml（ENOENT）。ファイルの場所とアクセス権を確認してください。' },
    { name: 'read_in_english', strings: en, text: "Could not read the file: C:/abc.yaml (ENOENT). Check the file's location and permissions." }
  ])('reports the failure of a $name and leaves the document as it was', async ({ strings, text }) => {
    documentStore.load('xyz.yaml', 'C:/xyz.yaml', 'abc')
    stubHost({ open: async () => ({ failed: 'ENOENT', path: 'C:/abc.yaml' }) })
    const calls: unknown[][] = []
    await openFile({ fail: (...args) => calls.push(args), strings, askComments: () => calls.push(['ask']) })
    expect(calls).toEqual([[text, 'open']])
    expect(documentStore.get()).toMatchObject({ name: 'xyz.yaml', path: 'C:/xyz.yaml', content: 'abc', dirty: false })
  })
})
