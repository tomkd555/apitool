import { describe, expect, it } from 'vitest'
import { emptyDraft, emptySchema } from '../../../../../src/shared/spec/draft'
import {
  addPattern,
  changeKind,
  kindOf,
  removePattern,
  whenItemNames,
  withInput,
  withServers
} from '../../../../../src/renderer/src/features/spec/edits'
import { categoryOf } from '../../../../../src/renderer/src/features/spec/ownership'
import { item, rule, schema, validDraft } from '../../../shared/spec/helpers'

describe('changeKind to not', () => {
  it('starts from the empty schema with an empty schema under not', () => {
    const before = schema({ type: 'integer', title: 'aaa', minimum: '1', nullable: true })

    expect(changeKind(before, 'not')).toEqual({ ...emptySchema(), type: 'not', title: 'aaa', not: emptySchema() })
  })

  it('drops the schema under not with the form', () => {
    expect(changeKind(schema({ type: 'not', not: schema({ type: 'string' }) }), 'string')).toEqual({ ...emptySchema(), type: 'string' })
  })

  it('is the kind of the schema', () => {
    expect(kindOf(schema({ type: 'not' }))).toBe('not')
  })
})

describe('addPattern and removePattern', () => {
  it('adds an empty entry at the end', () => {
    const entry = { pattern: '^a', schema: schema({ type: 'string' }) }

    expect(addPattern(schema({ type: 'object', patternProperties: [entry] })).patternProperties).toEqual([entry, { pattern: '', schema: emptySchema() }])
  })

  it('removes the entry at the index', () => {
    const [first, second, third] = ['^a', '^b', '^c'].map((pattern) => ({ pattern, schema: emptySchema() }))

    expect(removePattern(schema({ type: 'object', patternProperties: [first, second, third] }), 1).patternProperties).toEqual([first, third])
  })
})

describe('withServers', () => {
  it('sets the list and drops the key for an empty list', () => {
    expect(withServers(emptyDraft(), ['https://aaa.example.com']).servers).toEqual(['https://aaa.example.com'])
    expect('servers' in withServers({ ...emptyDraft(), servers: ['aaa'] }, [])).toBe(false)
  })
})

describe('the when rows of the kind present', () => {
  const draft = validDraft({
    input: [{ location: 'query', items: [item('abc', { required: false }), item('def', { required: false, schema: schema({ type: 'array', items: emptySchema() }) })] }]
  })

  it('offers an item of any type to a present row alone', () => {
    expect(whenItemNames(draft, '')).toEqual(['abc'])
    expect(whenItemNames(draft, '', true)).toEqual(['abc', 'def'])
  })

  it('keeps the kind of a present row where the type of its item changes', () => {
    const held = { ...draft, rules: [rule({ when: [{ item: 'abc', value: 'true', kind: 'present' }, { item: 'abc', value: '1', kind: 'string' }] })] }
    const input = [{ location: 'query' as const, items: [item('abc', { required: false, schema: schema({ type: 'integer' }) }), draft.input[0].items[1]] }]

    expect(withInput(held, input).rules[0].when.map((row) => row.kind)).toEqual(['present', 'number'])
  })
})

describe('categoryOf the new keys', () => {
  it.each([
    { location: 'servers[0]', category: 'basic' },
    { location: 'input.cookie.abc.schema.const', category: 'input' },
    { location: 'rules[0].when.abc.present', category: 'rules' }
  ])('names the category of the form: $location', ({ location, category }) => {
    expect(categoryOf(location)).toBe(category)
  })
})
