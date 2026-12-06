import { describe, expect, it } from 'vitest'
import {
  addProperty,
  changeKind,
  changeSchemeType,
  changeType,
  checklistNames,
  digitsOf,
  examplesFor,
  itemSchemaOf,
  itemTitleOf,
  kindOf,
  newItem,
  newRule,
  removeProperty,
  renameProperty,
  setFractionDigits,
  setPropertyRequired,
  setWholeDigits,
  suggestedFileName,
  toggleFlow,
  toggleName,
  whenItemNames,
  whenKind,
  withDeprecated,
  withContentType,
  withDescription,
  withEndpointDeprecated,
  withHeaders,
  withInput,
  withOthers,
  withRequestType,
  withSecurity,
  withStyle,
  withTags,
  withText
} from '../../../../../src/renderer/src/features/spec/edits'
import { emptyScheme, emptySchema, type FlowDraft, type LocationDraft, type SchemaDraft } from '../../../../../src/shared/spec/draft'
import { item, response, rule, schema, validDraft } from '../../../shared/spec/helpers'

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

describe('newRule', () => {
  it('returns a rule with one empty row under when', () => {
    expect(newRule()).toEqual({ id: '', when: [{ item: '', value: '', kind: 'string' }], require: [], forbid: [], response: null })
  })
})

describe('kindOf', () => {
  it.each([
    { name: 'no_type', from: emptySchema(), expected: '' },
    { name: 'integer', from: schema({ type: 'integer' }), expected: 'integer' },
    { name: 'number', from: schema({ type: 'number' }), expected: 'decimal' },
    { name: 'string_without_format', from: schema({ type: 'string', maxLength: '5' }), expected: 'string' },
    { name: 'string_with_date', from: schema({ type: 'string', format: 'date' }), expected: 'date' },
    { name: 'string_with_date_time', from: schema({ type: 'string', format: 'date-time' }), expected: 'datetime' },
    { name: 'string_with_uuid', from: schema({ type: 'string', format: 'uuid' }), expected: 'uuid' },
    { name: 'boolean', from: schema({ type: 'boolean' }), expected: 'boolean' },
    { name: 'array', from: schema({ type: 'array', items: emptySchema() }), expected: 'array' },
    { name: 'object', from: schema({ type: 'object' }), expected: 'object' }
  ])('returns $expected for $name', ({ from, expected }) => {
    expect(kindOf(from)).toEqual(expected)
  })
})

describe('changeKind', () => {
  it.each([
    { name: 'integer', kind: 'integer' as const, expected: schema({ type: 'integer' }) },
    { name: 'decimal', kind: 'decimal' as const, expected: schema({ type: 'number' }) },
    { name: 'date', kind: 'date' as const, expected: schema({ type: 'string', format: 'date' }) },
    { name: 'datetime', kind: 'datetime' as const, expected: schema({ type: 'string', format: 'date-time' }) },
    { name: 'uuid', kind: 'uuid' as const, expected: schema({ type: 'string', format: 'uuid' }) },
    { name: 'boolean', kind: 'boolean' as const, expected: schema({ type: 'boolean' }) },
    { name: 'array', kind: 'array' as const, expected: schema({ type: 'array', items: emptySchema() }) },
    { name: 'object', kind: 'object' as const, expected: schema({ type: 'object' }) },
    { name: 'not_selected', kind: '' as const, expected: emptySchema() }
  ])('returns the empty schema of the data type for $name', ({ kind, expected }) => {
    expect(changeKind(schema({ type: 'string', minLength: '1', enum: ['abc'], pattern: 'abc' }), kind)).toEqual(expected)
  })

  it.each([
    {
      name: 'string_to_date',
      from: schema({ type: 'string', maxLength: '5' }),
      kind: 'date' as const,
      expected: schema({ type: 'string', format: 'date' })
    },
    {
      name: 'date_to_string',
      from: schema({ type: 'string', format: 'date' }),
      kind: 'string' as const,
      expected: schema({ type: 'string' })
    }
  ])('drops the keywords of the earlier choice for $name', ({ from, kind, expected }) => {
    expect(changeKind(from, kind)).toEqual(expected)
  })

  it.each([
    { name: 'to_integer', kind: 'integer' as const, expected: schema({ type: 'integer', title: 'あああ' }) },
    { name: 'to_not_selected', kind: '' as const, expected: schema({ title: 'あああ' }) }
  ])('keeps the title for $name', ({ kind, expected }) => {
    expect(changeKind(schema({ type: 'string', title: 'あああ', maxLength: '5' }), kind)).toEqual(expected)
  })

  it('returns the same schema for the same data type', () => {
    const from = schema({ type: 'string', format: 'date' })
    expect(changeKind(from, 'date')).toBe(from)
  })
})

describe('digitsOf', () => {
  it.each([
    { name: 'no_bound', from: schema({ type: 'integer' }), expected: { whole: '', fraction: '' } },
    { name: 'maximum_999', from: schema({ type: 'integer', maximum: '999' }), expected: { whole: '3', fraction: '' } },
    { name: 'maximum_120', from: schema({ type: 'integer', maximum: '120' }), expected: { whole: '3', fraction: '' } },
    { name: 'maximum_0', from: schema({ type: 'integer', maximum: '0' }), expected: { whole: '1', fraction: '' } },
    { name: 'maximum_with_leading_zeros', from: schema({ type: 'integer', maximum: '007' }), expected: { whole: '1', fraction: '' } },
    { name: 'negative_maximum', from: schema({ type: 'integer', maximum: '-5' }), expected: { whole: '', fraction: '' } },
    { name: 'exponent_maximum', from: schema({ type: 'number', maximum: '1e3' }), expected: { whole: '', fraction: '' } },
    {
      name: 'decimal_5_and_2',
      from: schema({ type: 'number', maximum: '99999.99', multipleOf: '0.01' }),
      expected: { whole: '5', fraction: '2' }
    },
    { name: 'multiple_of_1', from: schema({ type: 'number', multipleOf: '1' }), expected: { whole: '', fraction: '0' } },
    { name: 'multiple_of_0_000001', from: schema({ type: 'number', multipleOf: '0.000001' }), expected: { whole: '', fraction: '6' } },
    { name: 'multiple_of_0_5', from: schema({ type: 'number', multipleOf: '0.5' }), expected: { whole: '', fraction: '' } }
  ])('returns the digits for $name', ({ from, expected }) => {
    expect(digitsOf(from)).toEqual(expected)
  })
})

describe('setWholeDigits', () => {
  it.each([
    {
      name: 'integer_3',
      from: schema({ type: 'integer' }),
      text: '3',
      expected: schema({ type: 'integer', minimum: '0', maximum: '999' })
    },
    {
      name: 'integer_15',
      from: schema({ type: 'integer' }),
      text: '15',
      expected: schema({ type: 'integer', minimum: '0', maximum: '999999999999999' })
    },
    {
      name: 'existing_minimum',
      from: schema({ type: 'integer', minimum: '-5', maximum: '9' }),
      text: '2',
      expected: schema({ type: 'integer', minimum: '-5', maximum: '99' })
    },
    {
      name: 'existing_exclusive_minimum',
      from: schema({ type: 'integer', exclusiveMinimum: '0' }),
      text: '2',
      expected: schema({ type: 'integer', exclusiveMinimum: '0', maximum: '99' })
    },
    {
      name: 'existing_exclusive_maximum',
      from: schema({ type: 'integer', minimum: '1', exclusiveMaximum: '50' }),
      text: '2',
      expected: schema({ type: 'integer', minimum: '1', maximum: '99' })
    },
    {
      name: 'decimal_5_beside_2_fraction_digits',
      from: schema({ type: 'number', multipleOf: '0.01' }),
      text: '5',
      expected: schema({ type: 'number', minimum: '0', maximum: '99999.99', multipleOf: '0.01' })
    },
    {
      name: 'empty_text',
      from: schema({ type: 'integer', minimum: '0', maximum: '999' }),
      text: '',
      expected: schema({ type: 'integer', minimum: '0' })
    }
  ])('returns the range for $name', ({ from, text, expected }) => {
    expect(setWholeDigits(from, text)).toEqual(expected)
  })

  it.each([
    { name: 'zero', from: schema({ type: 'integer', maximum: '9' }), text: '0' },
    { name: 'sixteen', from: schema({ type: 'integer', maximum: '9' }), text: '16' },
    { name: 'letters', from: schema({ type: 'integer', maximum: '9' }), text: 'abc' },
    { name: 'negative', from: schema({ type: 'integer', maximum: '9' }), text: '-1' },
    { name: 'fourteen_beside_2_fraction_digits', from: schema({ type: 'number', multipleOf: '0.01' }), text: '14' }
  ])('returns the same schema for $name', ({ from, text }) => {
    expect(setWholeDigits(from, text)).toBe(from)
  })
})

describe('setFractionDigits', () => {
  it.each([
    {
      name: '2_beside_nines',
      from: schema({ type: 'number', minimum: '0', maximum: '99999' }),
      text: '2',
      expected: schema({ type: 'number', minimum: '0', maximum: '99999.99', multipleOf: '0.01' })
    },
    {
      name: '0_beside_nines',
      from: schema({ type: 'number', maximum: '99.99', multipleOf: '0.01' }),
      text: '0',
      expected: schema({ type: 'number', maximum: '99', multipleOf: '1' })
    },
    {
      name: '6_without_maximum',
      from: schema({ type: 'number' }),
      text: '6',
      expected: schema({ type: 'number', multipleOf: '0.000001' })
    },
    {
      name: 'maximum_of_other_digits',
      from: schema({ type: 'number', maximum: '120' }),
      text: '1',
      expected: schema({ type: 'number', maximum: '120', multipleOf: '0.1' })
    },
    {
      name: 'empty_text',
      from: schema({ type: 'number', minimum: '0', maximum: '99999.99', multipleOf: '0.01' }),
      text: '',
      expected: schema({ type: 'number', minimum: '0', maximum: '99999' })
    }
  ])('returns multipleOf and the maximum for $name', ({ from, text, expected }) => {
    expect(setFractionDigits(from, text)).toEqual(expected)
  })

  it.each([
    { name: 'seven', from: schema({ type: 'number' }), text: '7' },
    { name: 'letters', from: schema({ type: 'number' }), text: 'abc' },
    { name: '6_beside_10_whole_digits', from: schema({ type: 'number', maximum: '9999999999' }), text: '6' }
  ])('returns the same schema for $name', ({ from, text }) => {
    expect(setFractionDigits(from, text)).toBe(from)
  })
})

describe('itemTitleOf', () => {
  const draft = validDraft({
    input: [{ location: 'body', items: [item('abc', { schema: schema({ type: 'string', title: 'あああ' }) }), item('xyz')] }]
  })

  it.each([
    { name: 'item_with_a_title', item: 'abc', expected: 'あああ' },
    { name: 'item_without_a_title', item: 'xyz', expected: '' },
    { name: 'unknown_item', item: 'def', expected: '' }
  ])('returns the title for $name', ({ item: name, expected }) => {
    expect(itemTitleOf(draft, name)).toEqual(expected)
  })
})

describe('kindOf of a schema with a format outside the data types', () => {
  it.each([
    { name: 'string_with_email', from: schema({ type: 'string', format: 'email' }), expected: 'string' },
    { name: 'integer_with_int64', from: schema({ type: 'integer', format: 'int64' }), expected: 'integer' },
    { name: 'any', from: schema({ type: 'any' }), expected: 'any' }
  ])('returns $expected for $name', ({ from, expected }) => {
    expect(kindOf(from)).toEqual(expected)
  })
})

describe('changeKind of a schema with keys for documents', () => {
  const from = schema({
    type: 'string',
    title: 'あああ',
    description: 'いいい',
    deprecated: true,
    readOnly: false,
    writeOnly: true,
    nullable: true,
    default: 'abc',
    example: 'def',
    format: 'email'
  })
  const kept = { title: 'あああ', description: 'いいい', deprecated: true, readOnly: false, writeOnly: true }

  it.each([
    { name: 'integer', kind: 'integer' as const, expected: schema({ ...kept, type: 'integer' }) },
    { name: 'any', kind: 'any' as const, expected: schema({ ...kept, type: 'any' }) },
    { name: 'not_selected', kind: '' as const, expected: schema(kept) }
  ])('keeps the description and the marks for $name', ({ kind, expected }) => {
    expect(changeKind(from, kind)).toEqual(expected)
  })
})

describe('checklistNames of nullable items', () => {
  const draft = validDraft({
    input: [
      {
        location: 'body',
        items: [
          item('abc', { required: false, schema: schema({ type: 'string', nullable: true }) }),
          item('def', { required: false, schema: schema({ type: 'string', nullable: false }) }),
          item('ghi', { required: false })
        ]
      }
    ]
  })

  it.each([
    { name: 'nothing_held', held: [] as string[], expected: ['def', 'ghi'] },
    { name: 'held_nullable_item', held: ['abc'], expected: ['def', 'ghi', 'abc'] }
  ])('lists the optional items without nullable for $name', ({ held, expected }) => {
    expect(checklistNames(draft, held)).toEqual(expected)
  })
})

describe('withDescription', () => {
  it.each([
    { name: 'a_text', from: item('abc'), text: 'あああ', expected: item('abc', { description: 'あああ' }) },
    { name: 'a_new_text', from: item('abc', { description: 'あああ' }), text: 'いいい', expected: item('abc', { description: 'いいい' }) }
  ])('returns the item with the description for $name', ({ from, text, expected }) => {
    expect(withDescription(from, text)).toEqual(expected)
  })

  it('returns the item without the key for an empty text', () => {
    expect(withDescription(item('abc', { description: 'あああ', deprecated: true }), '')).toStrictEqual(item('abc', { deprecated: true }))
  })
})

describe('withDeprecated', () => {
  it('returns the item with the mark', () => {
    expect(withDeprecated(item('abc', { deprecated: false }), true)).toEqual(item('abc', { deprecated: true }))
  })

  it.each([
    { name: 'true', from: item('abc', { description: 'あああ', deprecated: true }) },
    { name: 'false', from: item('abc', { description: 'あああ', deprecated: false }) }
  ])('returns the item without the key once the mark is taken away from $name', ({ from }) => {
    expect(withDeprecated(from, false)).toStrictEqual(item('abc', { description: 'あああ' }))
  })
})

describe('withOthers', () => {
  const other = { name: 'abc', ...response('404') }

  it('returns the draft with the other responses beside accepted and rejected', () => {
    expect(withOthers(validDraft(), [other]).output).toEqual({ accepted: response('200'), rejected: response('400'), others: [other] })
  })

  it('returns the draft without the key for an empty list', () => {
    const draft = withOthers(validDraft(), [other])

    expect(withOthers(draft, []).output).toStrictEqual({ accepted: response('200'), rejected: response('400') })
  })
})

describe('withContentType', () => {
  it('returns the response with the content type', () => {
    expect(withContentType(response('200'), 'application/problem+json')).toEqual({ ...response('200'), contentType: 'application/problem+json' })
  })

  it('returns the response without the key for an empty text', () => {
    expect(withContentType({ ...response('200'), contentType: 'abc' }, '')).toStrictEqual(response('200'))
  })
})

describe('withHeaders', () => {
  const header = { name: 'abc', required: true, schema: schema({ type: 'string' }) }

  it('returns the response with the headers', () => {
    expect(withHeaders(response('200'), [header])).toEqual({ ...response('200'), headers: [header] })
  })

  it('returns the response without the key for an empty list', () => {
    expect(withHeaders({ ...response('200'), headers: [header] }, [])).toStrictEqual(response('200'))
  })
})

describe('withText', () => {
  it('returns the holder with the text under the key', () => {
    expect(withText(validDraft(), 'summary', 'aaa')).toStrictEqual(validDraft({ summary: 'aaa' }))
  })

  it('returns the holder without the key for an empty text', () => {
    expect(withText(validDraft({ summary: 'aaa' }), 'summary', '')).toStrictEqual(validDraft())
  })

  it('returns a response with the text under the key', () => {
    expect(withText(response('200'), 'description', 'bbb')).toStrictEqual({ ...response('200'), description: 'bbb' })
  })
})

describe('withTags', () => {
  it('returns the draft with the tags', () => {
    expect(withTags(validDraft(), ['aaa', ''])).toStrictEqual(validDraft({ tags: ['aaa', ''] }))
  })

  it('returns the draft without the key for an empty list', () => {
    expect(withTags(validDraft({ tags: ['aaa'] }), [])).toStrictEqual(validDraft())
  })
})

describe('withEndpointDeprecated', () => {
  it('returns the draft with the mark', () => {
    expect(withEndpointDeprecated(validDraft(), true)).toStrictEqual(validDraft({ deprecated: true }))
  })

  it.each([
    { name: 'a draft with the mark', draft: validDraft({ deprecated: true }) },
    { name: 'a draft with the mark as false', draft: validDraft({ deprecated: false }) }
  ])('returns the draft without the key once the mark is taken away from $name', ({ draft }) => {
    expect(withEndpointDeprecated(draft, false)).toStrictEqual(validDraft())
  })
})

describe('withSecurity', () => {
  it('returns the draft with the schemes', () => {
    expect(withSecurity(validDraft(), [emptyScheme()])).toStrictEqual(validDraft({ security: [emptyScheme()] }))
  })

  it('returns the draft without the key for an empty list', () => {
    expect(withSecurity(validDraft({ security: [emptyScheme()] }), [])).toStrictEqual(validDraft())
  })
})

describe('changeSchemeType', () => {
  it('returns a scheme of the type with the id and without the keys of the earlier type', () => {
    const earlier = { ...emptyScheme(), id: 'abc', type: 'apiKey' as const, in: 'header' as const, name: 'def' }

    expect(changeSchemeType(earlier, 'http')).toStrictEqual({ ...emptyScheme(), id: 'abc', type: 'http' })
  })
})

describe('toggleFlow', () => {
  const flow = (name: FlowDraft['name'], tokenUrl = ''): FlowDraft => ({ name, authorizationUrl: '', tokenUrl, refreshUrl: '', scopes: [] })

  it.each([
    { name: 'a checked flow at the end', flows: [flow('password', 'abc')], flowName: 'implicit' as const, checked: true, expected: [flow('password', 'abc'), flow('implicit')] },
    { name: 'the flows as they are for a flow they hold', flows: [flow('password', 'abc')], flowName: 'password' as const, checked: true, expected: [flow('password', 'abc')] },
    { name: 'the flows without an unchecked flow', flows: [flow('password'), flow('implicit')], flowName: 'password' as const, checked: false, expected: [flow('implicit')] },
    { name: 'the flows as they are for an unchecked flow they lack', flows: [flow('implicit')], flowName: 'password' as const, checked: false, expected: [flow('implicit')] }
  ])('returns $name', ({ flows, flowName, checked, expected }) => {
    expect(toggleFlow(flows, flowName, checked)).toStrictEqual(expected)
  })
})

describe('withStyle', () => {
  it('returns the item with the style', () => {
    expect(withStyle(item('abc'), 'csv')).toStrictEqual(item('abc', { style: 'csv' }))
  })

  it('returns the item without the key for the empty choice', () => {
    expect(withStyle(item('abc', { style: 'csv' }), '')).toStrictEqual(item('abc'))
  })
})

describe('withRequestType', () => {
  it('returns the draft with the form of the request body', () => {
    expect(withRequestType(validDraft(), 'application/x-www-form-urlencoded')).toStrictEqual(validDraft({ requestContentType: 'application/x-www-form-urlencoded' }))
  })

  it('returns the draft without the key for the empty choice', () => {
    expect(withRequestType(validDraft({ requestContentType: 'application/json' }), '')).toStrictEqual(validDraft())
  })
})
