/// <reference lib="dom" />
import { beforeEach, describe, expect, it } from 'vitest'
import { documentStore } from '../../../../../src/renderer/src/lib/document-state'
import { specStore } from '../../../../../src/renderer/src/features/spec/store'
import { emptyDraft, type SpecDraft } from '../../../../../src/shared/spec/draft'

type Step = { op: 'update'; endpoint: string; at: number; key?: string } | { op: 'undo' } | { op: 'redo' }

let now = 0
const named = (endpoint: string): SpecDraft => ({ ...emptyDraft(), endpoint })
const update = (endpoint: string, at: number, key?: string): Step => ({ op: 'update', endpoint, at, key })
const undo: Step = { op: 'undo' }
const redo: Step = { op: 'redo' }

function play(steps: Step[]): void {
  for (const step of steps) {
    if (step.op === 'update') {
      now = step.at
      specStore.update(named(step.endpoint), step.key)
    } else {
      specStore[step.op]()
    }
  }
}

const text = (endpoint: string): string =>
  `endpoint: ${endpoint}\nmethod: ""\npath: ""\noutput:\n  accepted:\n    status: ""\n    schema: {}\n  rejected:\n    status: ""\n    schema: {}\n`

beforeEach(() => {
  now = 0
  specStore.setClock(() => now)
  documentStore.reset()
  specStore.replace(emptyDraft(), { showAll: false })
})

describe('specStore history depths', () => {
  it.each([
    { name: 'no_step', steps: [], expected: { undoDepth: 0, redoDepth: 0 } },
    { name: 'two_updates', steps: [update('aaa', 0), update('bbb', 10)], expected: { undoDepth: 2, redoDepth: 0 } },
    { name: 'update_then_undo', steps: [update('aaa', 0), undo], expected: { undoDepth: 0, redoDepth: 1 } },
    { name: 'update_undo_redo', steps: [update('aaa', 0), undo, redo], expected: { undoDepth: 1, redoDepth: 0 } },
    {
      name: 'update_after_undo_clears_redo',
      steps: [update('aaa', 0), undo, update('bbb', 10)],
      expected: { undoDepth: 1, redoDepth: 0 }
    },
    { name: 'undo_with_empty_stack', steps: [undo], expected: { undoDepth: 0, redoDepth: 0 } },
    { name: 'redo_with_empty_stack', steps: [redo], expected: { undoDepth: 0, redoDepth: 0 } }
  ])('counts the depths for $name', ({ steps, expected }) => {
    play(steps)
    const state = specStore.get()
    expect({ undoDepth: state.undoDepth, redoDepth: state.redoDepth }).toEqual(expected)
    expect({ undoDepth: documentStore.get().undoDepth, redoDepth: documentStore.get().redoDepth }).toEqual(expected)
  })
})

describe('specStore coalescing', () => {
  it.each([
    { name: 'same_key_after_999_ms', steps: [update('aaa', 0, 'endpoint'), update('aab', 999, 'endpoint')], expected: 1 },
    { name: 'same_key_after_1000_ms', steps: [update('aaa', 0, 'endpoint'), update('aab', 1000, 'endpoint')], expected: 1 },
    { name: 'same_key_after_1001_ms', steps: [update('aaa', 0, 'endpoint'), update('aab', 1001, 'endpoint')], expected: 2 },
    { name: 'different_keys', steps: [update('aaa', 0, 'endpoint'), update('aab', 10, 'path')], expected: 2 },
    { name: 'one_update_without_key', steps: [update('aaa', 0, 'endpoint'), update('aab', 10)], expected: 2 },
    { name: 'two_updates_without_key', steps: [update('aaa', 0), update('aab', 10)], expected: 2 },
    { name: 'same_key_after_undo', steps: [update('aaa', 0, 'endpoint'), undo, update('aab', 10, 'endpoint')], expected: 1 }
  ])('gives the undo depth for $name', ({ steps, expected }) => {
    play(steps)
    expect(specStore.get().undoDepth).toEqual(expected)
  })

  it('undoes coalesced updates to the draft before the first one', () => {
    play([update('aaa', 0, 'endpoint'), update('aab', 500, 'endpoint'), undo])
    expect(specStore.get().draft).toEqual(emptyDraft())
  })
})

describe('specStore undo and redo', () => {
  it.each([
    { name: 'undo_restores_previous_draft', steps: [update('aaa', 0), update('bbb', 10), undo], expected: 'aaa' },
    { name: 'redo_restores_undone_draft', steps: [update('aaa', 0), update('bbb', 10), undo, redo], expected: 'bbb' },
    { name: 'undo_to_first_draft', steps: [update('aaa', 0), undo], expected: '' }
  ])('returns the endpoint for $name', ({ steps, expected }) => {
    play(steps)
    expect(specStore.get().draft.endpoint).toEqual(expected)
  })
})

describe('specStore document text', () => {
  it.each([
    { name: 'after_update', steps: [update('abc', 0)], expected: { content: text('abc'), dirty: true } },
    { name: 'after_undo_of_the_only_update', steps: [update('abc', 0), undo], expected: { content: text('""'), dirty: true } }
  ])('writes the draft as YAML and marks the document changed $name', ({ steps, expected }) => {
    play(steps)
    expect({ content: documentStore.get().content, dirty: documentStore.get().dirty }).toEqual(expected)
  })
})

describe('specStore.replace', () => {
  it.each([
    { name: 'show_all_off', showAll: false },
    { name: 'show_all_on', showAll: true }
  ])('opens the draft with empty stacks and no touched field for $name', ({ showAll }) => {
    play([update('aaa', 0), undo])
    specStore.touch('endpoint')
    specStore.replace(named('bbb'), { showAll })
    const state = specStore.get()
    expect({
      endpoint: state.draft.endpoint,
      undoDepth: state.undoDepth,
      redoDepth: state.redoDepth,
      touched: state.touched.size,
      showAll: state.showAll
    }).toEqual({ endpoint: 'bbb', undoDepth: 0, redoDepth: 0, touched: 0, showAll })
  })

  it('leaves the document unchanged', () => {
    specStore.replace(named('bbb'), { showAll: false })
    expect(documentStore.get().dirty).toEqual(false)
  })
})

describe('specStore touch and revealAll', () => {
  it('collects the touched locations once each', () => {
    specStore.touch('endpoint')
    specStore.touch('endpoint')
    specStore.touch('path')
    expect([...specStore.get().touched]).toEqual(['endpoint', 'path'])
  })

  it('sets showAll', () => {
    specStore.revealAll()
    expect(specStore.get().showAll).toEqual(true)
  })
})

describe('specStore.untouch', () => {
  it.each([
    { name: 'touched_location', touched: ['endpoint', 'path'], location: 'endpoint', expected: ['path'] },
    { name: 'location_never_touched', touched: ['path'], location: 'endpoint', expected: ['path'] }
  ])('returns the other touched locations for $name', ({ touched, location, expected }) => {
    for (const entry of touched) specStore.touch(entry)
    specStore.untouch(location)
    expect([...specStore.get().touched]).toEqual(expected)
  })
})

describe('specStore.replace opened count', () => {
  it('counts one more opened document', () => {
    const before = specStore.get().opened
    specStore.replace(named('bbb'), { showAll: false })
    expect(specStore.get().opened).toEqual(before + 1)
  })
})
