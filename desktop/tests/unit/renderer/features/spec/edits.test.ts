import { describe, expect, it } from 'vitest'
import {
  addProperty,
  changeType,
  checklistNames,
  examplesFor,
  itemSchemaOf,
  newItem,
  removeProperty,
  renameProperty,
  setPropertyRequired,
  suggestedFileName,
  toggleName,
  whenItemNames,
  whenKind,
  withInput
} from '../../../../../src/renderer/src/features/spec/edits'
import { emptySchema, type LocationDraft, type SchemaDraft } from '../../../../../src/shared/spec/draft'
import { item, rule, schema, validDraft } from '../../../shared/spec/helpers'

const text = schema({ type: 'string' })
const object = (names: string[], required: string[]): SchemaDraft =>
  schema({ type: 'object', properties: names.map((name) => ({ name, schema: text })), required })

describe('changeType', () => {
  it.each([
    {
      name: 'string_to_integer_drops_keywords',
      from: schema({ type: 'string', minLength: '1', enum: ['abc'], pattern: 'abc' }),
      type: 'integer' as const,
      expected: schema({ type: 'integer' })
    },
    {
      name: 'string_to_array_adds_empty_items',
      from: schema({ type: 'string', minLength: '1' }),
      type: 'array' as const,
      expected: schema({ type: 'array', items: emptySchema() })
    },
    {
      name: 'array_to_object_drops_items',
      from: schema({ type: 'array', items: text, minItems: '1' }),
      type: 'object' as const,
      expected: schema({ type: 'object' })
    },
    {
      name: 'empty_to_string',
      from: emptySchema(),
      type: 'string' as const,
      expected: schema({ type: 'string' })
    },
    {
      name: 'string_to_unchosen',
      from: schema({ type: 'string', minLength: '1' }),
      type: '' as const,
      expected: emptySchema()
    }
  ])('returns the empty schema of the new type for $name', ({ from, type, expected }) => {
    expect(changeType(from, type)).toEqual(expected)
  })

  it('returns the same schema for the same type', () => {
    const from = schema({ type: 'string', minLength: '1' })
    expect(changeType(from, 'string')).toBe(from)
  })
})

describe('renameProperty', () => {
  it.each([
    {
      name: 'required_entry_follows',
      from: object(['abc', 'xyz'], ['abc']),
      index: 0,
      to: 'def',
      expected: object(['def', 'xyz'], ['def'])
    },
    {
      name: 'optional_stays_out_of_required',
      from: object(['abc', 'xyz'], ['xyz']),
      index: 0,
      to: 'def',
      expected: object(['def', 'xyz'], ['xyz'])
    },
    {
      name: 'rename_to_a_name_already_required',
      from: object(['abc', 'xyz'], ['abc', 'xyz']),
      index: 0,
      to: 'xyz',
      expected: object(['xyz', 'xyz'], ['xyz'])
    },
    {
      name: 'duplicate_name_keeps_the_shared_entry',
      from: object(['abc', 'abc'], ['abc']),
      index: 0,
      to: 'def',
      expected: object(['def', 'abc'], ['abc', 'def'])
    },
    {
      name: 'empty_name',
      from: object([''], ['']),
      index: 0,
      to: 'a',
      expected: object(['a'], ['a'])
    }
  ])('renames the property and its required entry for $name', ({ from, index, to, expected }) => {
    expect(renameProperty(from, index, to)).toEqual(expected)
  })
})

describe('renameProperty after addProperty', () => {
  it('keeps both typed names required', () => {
    const added = addProperty(addProperty(schema({ type: 'object' })))
    const renamed = renameProperty(renameProperty(added, 0, 'abc'), 1, 'xyz')
    expect([...renamed.required].sort()).toEqual(['abc', 'xyz'])
  })
})

describe('removeProperty', () => {
  it.each([
    {
      name: 'required_property',
      from: object(['abc', 'xyz'], ['abc', 'xyz']),
      index: 0,
      expected: object(['xyz'], ['xyz'])
    },
    {
      name: 'optional_property',
      from: object(['abc', 'xyz'], ['xyz']),
      index: 0,
      expected: object(['xyz'], ['xyz'])
    },
    {
      name: 'duplicate_name_keeps_the_entry',
      from: object(['abc', 'abc'], ['abc']),
      index: 1,
      expected: object(['abc'], ['abc'])
    },
    {
      name: 'last_property',
      from: object(['abc'], ['abc']),
      index: 0,
      expected: object([], [])
    }
  ])('drops the property and its required entry for $name', ({ from, index, expected }) => {
    expect(removeProperty(from, index)).toEqual(expected)
  })
})

describe('addProperty', () => {
  it.each([
    {
      name: 'first_property',
      from: object([], []),
      expected: schema({ type: 'object', properties: [{ name: '', schema: emptySchema() }], required: [''] })
    },
    {
      name: 'second_blank_property_keeps_one_entry',
      from: schema({ type: 'object', properties: [{ name: '', schema: emptySchema() }], required: [''] }),
      expected: schema({
        type: 'object',
        properties: [
          { name: '', schema: emptySchema() },
          { name: '', schema: emptySchema() }
        ],
        required: ['']
      })
    }
  ])('appends a required property with an empty schema for $name', ({ from, expected }) => {
    expect(addProperty(from)).toEqual(expected)
  })

  it('leaves an optional property without a name optional', () => {
    const from = schema({ type: 'object', properties: [{ name: '', schema: emptySchema() }], required: [] })

    expect(addProperty(from).required).toEqual([])
  })
})

describe('setPropertyRequired', () => {
  it.each([
    { name: 'optional_to_required', from: object(['abc', 'xyz'], ['xyz']), required: true, expected: object(['abc', 'xyz'], ['xyz', 'abc']) },
    { name: 'required_to_optional', from: object(['abc', 'xyz'], ['abc', 'xyz']), required: false, expected: object(['abc', 'xyz'], ['xyz']) },
    { name: 'already_required', from: object(['abc'], ['abc']), required: true, expected: object(['abc'], ['abc']) },
    { name: 'already_optional', from: object(['abc'], []), required: false, expected: object(['abc'], []) }
  ])('returns the required list for $name', ({ from, required, expected }) => {
    expect(setPropertyRequired(from, 0, required)).toEqual(expected)
  })
})

describe('examplesFor', () => {
  it.each([
    { name: 'no_pattern', pattern: null, current: { valid: 'abc', invalid: 'xyz' }, expected: null },
    { name: 'pattern_without_examples', pattern: 'abc', current: null, expected: { valid: '', invalid: '' } },
    { name: 'pattern_with_examples', pattern: 'abc', current: { valid: 'abc', invalid: 'xyz' }, expected: { valid: 'abc', invalid: 'xyz' } },
    { name: 'empty_pattern', pattern: '', current: null, expected: { valid: '', invalid: '' } }
  ])('returns the examples for $name', ({ pattern, current, expected }) => {
    expect(examplesFor(pattern, current)).toEqual(expected)
  })
})

describe('whenKind', () => {
  it.each([
    { name: 'boolean_true', type: 'boolean' as const, value: 'true', expected: 'boolean' },
    { name: 'boolean_false', type: 'boolean' as const, value: 'false', expected: 'boolean' },
    { name: 'boolean_other_text', type: 'boolean' as const, value: 'abc', expected: 'string' },
    { name: 'boolean_empty', type: 'boolean' as const, value: '', expected: 'string' },
    { name: 'integer_digits', type: 'integer' as const, value: '18', expected: 'number' },
    { name: 'number_decimal', type: 'number' as const, value: '-1.5', expected: 'number' },
    { name: 'number_exponent', type: 'number' as const, value: '1e3', expected: 'number' },
    { name: 'integer_not_numeric', type: 'integer' as const, value: 'abc', expected: 'string' },
    { name: 'number_hex', type: 'number' as const, value: '0x10', expected: 'string' },
    { name: 'string_digits', type: 'string' as const, value: '18', expected: 'string' },
    { name: 'string_true', type: 'string' as const, value: 'true', expected: 'string' },
    { name: 'unchosen_type', type: '' as const, value: '18', expected: 'string' }
  ])('returns the kind for $name', ({ type, value, expected }) => {
    expect(whenKind(type, value)).toEqual(expected)
  })
})

describe('whenItemNames', () => {
  const draft = validDraft({
    input: [
      {
        location: 'query',
        items: [
          item('abc', { schema: schema({ type: 'string' }) }),
          item('count', { schema: schema({ type: 'integer' }) }),
          item('tags', { schema: schema({ type: 'array', items: text }) }),
          item('flag', { schema: schema({ type: 'boolean' }) })
        ]
      },
      { location: 'body', items: [item('addr', { schema: schema({ type: 'object' }) }), item('kind', { schema: emptySchema() })] }
    ]
  })

  it.each([
    { name: 'no_current_row_item', current: '', expected: ['abc', 'count', 'flag'] },
    { name: 'current_is_listed', current: 'count', expected: ['abc', 'count', 'flag'] },
    { name: 'current_is_an_array_item', current: 'tags', expected: ['abc', 'count', 'flag', 'tags'] },
    { name: 'current_matches_no_item', current: 'zzz', expected: ['abc', 'count', 'flag', 'zzz'] }
  ])('lists the names for $name', ({ current, expected }) => {
    expect(whenItemNames(draft, current)).toEqual(expected)
  })
})

describe('itemSchemaOf', () => {
  it.each([
    { name: 'item_under_query', itemName: 'abc', expected: schema({ type: 'integer' }) },
    { name: 'item_under_body', itemName: 'xyz', expected: schema({ type: 'boolean' }) },
    { name: 'no_such_item', itemName: 'zzz', expected: undefined }
  ])('returns the schema for $name', ({ itemName, expected }) => {
    const draft = validDraft({
      input: [
        { location: 'query', items: [item('abc', { schema: schema({ type: 'integer' }) })] },
        { location: 'body', items: [item('xyz', { schema: schema({ type: 'boolean' }) })] }
      ]
    })
    expect(itemSchemaOf(draft, itemName)).toEqual(expected)
  })
})

describe('checklistNames', () => {
  const draft = validDraft({
    input: [
      {
        location: 'query',
        items: [item('abc', { required: false }), item('def', { required: true }), item('ghi', { required: null })]
      },
      { location: 'body', items: [item('jkl', { required: false })] }
    ]
  })

  it.each([
    { name: 'nothing_held', held: [] as string[], expected: ['abc', 'jkl'] },
    { name: 'held_optional_item', held: ['jkl'], expected: ['abc', 'jkl'] },
    { name: 'held_required_item', held: ['def'], expected: ['abc', 'jkl', 'def'] },
    { name: 'held_unknown_name', held: ['zzz', 'zzz'], expected: ['abc', 'jkl', 'zzz'] }
  ])('lists the optional items and the held names for $name', ({ held, expected }) => {
    expect(checklistNames(draft, held)).toEqual(expected)
  })
})

describe('toggleName', () => {
  it.each([
    { name: 'tick_appends', list: ['abc'], name_: 'def', checked: true, expected: ['abc', 'def'] },
    { name: 'tick_a_held_name', list: ['abc'], name_: 'abc', checked: true, expected: ['abc'] },
    { name: 'untick_removes', list: ['abc', 'def'], name_: 'abc', checked: false, expected: ['def'] },
    { name: 'untick_a_name_not_held', list: ['abc'], name_: 'def', checked: false, expected: ['abc'] }
  ])('returns the list for $name', ({ list, name_, checked, expected }) => {
    expect(toggleName(list, name_, checked)).toEqual(expected)
  })
})

describe('suggestedFileName', () => {
  it.each([
    { name: 'unnamed_document', endpoint: 'users.create', documentName: null, expected: 'users.create.yaml' },
    { name: 'empty_endpoint', endpoint: '', documentName: null, expected: null },
    { name: 'named_document', endpoint: 'users.create', documentName: 'abc.yaml', expected: null }
  ])('returns the suggestion for $name', ({ endpoint, documentName, expected }) => {
    expect(suggestedFileName(endpoint, documentName)).toEqual(expected)
  })
})

describe('newItem', () => {
  it('returns a required item with an empty schema', () => {
    expect(newItem()).toEqual({ name: '', required: true, schema: emptySchema(), examples: null })
  })
})

describe('withInput', () => {
  const body = (...items: ReturnType<typeof item>[]): LocationDraft[] => [{ location: 'body', items }]
  const typed = (name: string, type: 'string' | 'integer' | 'boolean') => item(name, { schema: schema({ type }) })
  const when = (value: string, kind: 'string' | 'number' | 'boolean') => [rule({ when: [{ item: 'abc', value, kind }] })]
  it.each([
    { name: 'string_to_integer', from: 'string' as const, to: 'integer' as const, value: '5', before: 'string' as const, expected: 'number' as const },
    { name: 'integer_to_string', from: 'integer' as const, to: 'string' as const, value: '5', before: 'number' as const, expected: 'string' as const },
    { name: 'boolean_to_string', from: 'boolean' as const, to: 'string' as const, value: 'true', before: 'boolean' as const, expected: 'string' as const }
  ])('writes the row in the kind of the new type for $name', ({ from, to, value, before, expected }) => {
    const draft = validDraft({ input: body(typed('abc', from)), rules: when(value, before) })
    expect(withInput(draft, body(typed('abc', to))).rules).toEqual(when(value, expected))
  })

  it.each([
    { name: 'type_of_another_item', next: body(typed('abc', 'string'), typed('xyz', 'integer')) },
    { name: 'rename', next: body(typed('def', 'string'), typed('xyz', 'string')) },
    { name: 'rename_to_the_name_of_another_item', next: body(typed('abc', 'string'), typed('abc', 'string')) },
    { name: 'item_removed_above', next: body(typed('xyz', 'string')) },
    {
      name: 'keyword',
      next: body(item('abc', { schema: schema({ type: 'string', minLength: '1' }) }), typed('xyz', 'string'))
    }
  ])('leaves the rows as they are for $name', ({ next }) => {
    // The row holds a number on a string item, so a rewrite from the type of its item would change it.
    const rows = when('5', 'number')
    const draft = validDraft({ input: body(typed('abc', 'string'), typed('xyz', 'string')), rules: rows })
    const result = withInput(draft, next)
    expect(result.rules).toEqual(rows)
    expect(result.input).toEqual(next)
  })

  it('leaves the rows as they are while an item takes the name of another on its way to a new name', () => {
    const rows = [rule({ when: [{ item: 'xyz', value: '5', kind: 'string' }] })]
    let draft = validDraft({ input: body(typed('abc', 'string'), typed('xyz', 'integer')), rules: rows })

    for (const name of ['xy', 'xyz', 'xyz2']) draft = withInput(draft, body(typed(name, 'string'), typed('xyz', 'integer')))

    expect(draft.rules).toEqual(rows)
  })
})
