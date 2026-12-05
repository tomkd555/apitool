import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSpec } from '@apitool/core/load'
import { check } from '../../../../src/shared/spec/check'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { toYaml } from '../../../../src/shared/spec/toYaml'
import type { SchemaDraft, SpecDraft } from '../../../../src/shared/spec/draft'
import { item, rule, schema, validDraft } from './helpers'

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../../tests/fixtures/specs/${name}.yaml`, import.meta.url)), 'utf8')

const bodyItem = (name: string, fields: Partial<SchemaDraft>, required: boolean | null = true) => ({
  location: 'body' as const,
  items: [item(name, { required, schema: schema(fields) })]
})

describe('fromYaml of the fixtures with the small constructs', () => {
  it.each(['small.keywords', 'request.cookies', 'root.body'])('gives the spec apitool reads from the file: %s', (name) => {
    const result = fromYaml(fixture(name))
    if (!result.ok) throw new Error(JSON.stringify(result.problems))

    expect(parseSpec(toYaml(result.draft))).toEqual(parseSpec(fixture(name)))
  })
})

describe('fromYaml of toYaml of a draft with the small constructs', () => {
  it.each<{ name: string; fields: Partial<SpecDraft> }>([
    { name: 'const_string', fields: { input: [bodyItem('abc', { type: 'string', const: 'aaa' })] } },
    { name: 'const_string_with_numeric_text', fields: { input: [bodyItem('abc', { type: 'string', const: '12' })] } },
    { name: 'const_integer', fields: { input: [bodyItem('abc', { type: 'integer', const: '2' })] } },
    { name: 'const_number_as_typed', fields: { input: [bodyItem('abc', { type: 'number', const: '0.50' })] } },
    { name: 'const_boolean_true', fields: { input: [bodyItem('abc', { type: 'boolean', const: 'true' })] } },
    { name: 'const_boolean_false', fields: { input: [bodyItem('abc', { type: 'boolean', const: 'false' })] } },
    { name: 'min_and_max_properties', fields: { input: [bodyItem('abc', { type: 'object', minProperties: '1', maxProperties: '3' })] } },
    {
      name: 'pattern_properties',
      fields: {
        input: [
          bodyItem('abc', {
            type: 'object',
            additionalProperties: false,
            patternProperties: [
              { pattern: '^x-', schema: schema({ type: 'string', minLength: '1' }) },
              { pattern: '^y-', schema: schema({ type: 'integer' }) }
            ]
          })
        ]
      }
    },
    { name: 'not', fields: { input: [bodyItem('abc', { type: 'not', not: schema({ type: 'integer', minimum: '0' }) })] } },
    { name: 'not_with_keys_beside', fields: { input: [bodyItem('abc', { type: 'not', not: schema({ type: 'string', enum: ['aaa'] }), title: 'bbb', description: 'ccc', deprecated: true })] } },
    { name: 'not_without_a_schema', fields: { input: [bodyItem('abc', { type: 'not', not: schema({}) })] } },
    { name: 'method_query', fields: { method: 'QUERY' } },
    { name: 'servers', fields: { servers: ['https://aaa.example.com', 'https://bbb.example.com'] } },
    { name: 'cookie_location', fields: { input: [{ location: 'cookie', items: [item('abc')] }] } },
    { name: 'root_item', fields: { input: [bodyItem('$root', { type: 'array', items: schema({ type: 'string' }) })] } },
    {
      name: 'when_present',
      fields: {
        input: [{ location: 'query', items: [item('abc', { required: false }), item('def', { required: false, schema: schema({ type: 'integer' }) })] }],
        rules: [
          rule({ when: [{ item: 'abc', value: 'true', kind: 'present' }, { item: 'def', value: 'false', kind: 'present' }], require: [] }),
          rule({ id: 'def', when: [{ item: 'def', value: '1', kind: 'number' }, { item: 'abc', value: 'false', kind: 'present' }] })
        ]
      }
    }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft(fields)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it('writes servers after security and the keys of an object in the order of the format', () => {
    const draft = validDraft({
      servers: ['https://aaa.example.com'],
      input: [bodyItem('abc', { type: 'object', patternProperties: [{ pattern: '^x', schema: schema({ type: 'string' }) }], minProperties: '1' })]
    })
    const text = toYaml(draft)

    expect(text.indexOf('servers:')).toBeLessThan(text.indexOf('input:'))
    expect(text.indexOf('patternProperties:')).toBeLessThan(text.indexOf('minProperties:'))
  })

  it('keeps servers out of the file where the draft has none', () => {
    expect(toYaml(validDraft())).not.toContain('servers')
  })

  it('writes a when entry of the kind present as a map', () => {
    const draft = validDraft({ rules: [rule({ when: [{ item: 'abc', value: 'true', kind: 'present' }] })] })

    expect(toYaml(draft)).toContain('    when:\n      abc:\n        present: true\n')
  })
})

describe('fromYaml of a file with the small constructs outside their place', () => {
  const doc = (...lines: string[]): string => ['endpoint: abc', 'method: GET', 'path: /abc', ...lines].join('\n')
  const body = (schemaText: string): string => doc('input:', '  body:', '    ghi:', '      schema:', schemaText)
  const locationsOf = (text: string): string[] => {
    const result = fromYaml(text)
    return result.ok ? [] : result.problems.map((problem) => problem.location)
  }

  it.each([
    { name: 'const_on_array', text: '        type: array\n        const: 1', location: 'input.body.ghi.schema.const' },
    { name: 'const_on_any', text: '        type: any\n        const: 1', location: 'input.body.ghi.schema.const' },
    { name: 'const_string_given_a_number', text: '        type: string\n        const: 1', location: 'input.body.ghi.schema.const' },
    { name: 'const_integer_given_a_boolean', text: '        type: integer\n        const: true', location: 'input.body.ghi.schema.const' },
    { name: 'const_boolean_given_a_string', text: '        type: boolean\n        const: "true"', location: 'input.body.ghi.schema.const' },
    { name: 'min_properties_on_string', text: '        type: string\n        minProperties: 1', location: 'input.body.ghi.schema.minProperties' },
    { name: 'min_properties_a_boolean', text: '        type: object\n        minProperties: true', location: 'input.body.ghi.schema.minProperties' },
    { name: 'max_properties_not_a_number', text: '        type: object\n        maxProperties: true', location: 'input.body.ghi.schema.maxProperties' },
    { name: 'pattern_properties_on_array', text: '        type: array\n        patternProperties: {}', location: 'input.body.ghi.schema.patternProperties' },
    { name: 'pattern_properties_empty', text: '        type: object\n        patternProperties: {}', location: 'input.body.ghi.schema.patternProperties' },
    { name: 'pattern_properties_a_list', text: '        type: object\n        patternProperties: []', location: 'input.body.ghi.schema.patternProperties' },
    { name: 'pattern_schema_with_unknown_key', text: '        type: object\n        patternProperties:\n          "^a": { type: string, aaa: 1 }', location: 'input.body.ghi.schema.patternProperties.^a.aaa' },
    { name: 'type_beside_not', text: '        type: string\n        not: { type: string }', location: 'input.body.ghi.schema.not' },
    { name: 'nullable_beside_not', text: '        not: { type: string }\n        nullable: true', location: 'input.body.ghi.schema.nullable' },
    { name: 'not_given_a_list', text: '        not: []', location: 'input.body.ghi.schema.not' },
    { name: 'not_schema_without_type', text: '        not: { type: aaa }', location: 'input.body.ghi.schema.not.type' }
  ])('returns a problem at the key: $name', ({ text, location }) => {
    expect(locationsOf(body(text))).toContain(location)
  })

  it.each([
    { name: 'servers_not_a_list', text: doc('servers: aaa'), location: 'servers' },
    { name: 'servers_empty', text: doc('servers: []'), location: 'servers' },
    { name: 'servers_member_not_a_string', text: doc('servers:', '  - 1'), location: 'servers[0]' },
    { name: 'method_in_lower_case', text: 'endpoint: abc\nmethod: query\npath: /abc', location: 'method' },
    { name: 'unknown_location', text: doc('input:', '  aaa: {}'), location: 'input.aaa' },
    { name: 'when_present_not_a_flag', text: doc('rules:', '  - id: abc', '    when: { def: { present: aaa } }'), location: 'rules[0].when.def.present' },
    { name: 'when_present_missing', text: doc('rules:', '  - id: abc', '    when: { def: {} }'), location: 'rules[0].when.def' },
    { name: 'when_map_with_another_key', text: doc('rules:', '  - id: abc', '    when: { def: { aaa: true } }'), location: 'rules[0].when.def.aaa' },
    { name: 'when_a_list', text: doc('rules:', '  - id: abc', '    when: { def: [] }'), location: 'rules[0].when.def' }
  ])('returns a problem at the key: $name', ({ text, location }) => {
    expect(locationsOf(text)).toContain(location)
  })
})

describe('check of a draft with the small constructs', () => {
  const locations = (draft: SpecDraft): string[] => check(draft).map((error) => error.location)

  it('returns no error for a draft that apitool accepts', () => {
    const draft = validDraft({
      method: 'QUERY',
      servers: ['https://aaa.example.com'],
      input: [
        { location: 'cookie', items: [item('abc', { schema: schema({ type: 'string', const: 'aaa' }) })] },
        {
          location: 'body',
          items: [
            item('def', { required: false, schema: schema({ type: 'object', minProperties: '1', patternProperties: [{ pattern: '^x', schema: schema({ type: 'string' }) }] }) }),
            item('ghi', { required: false, schema: schema({ type: 'not', not: schema({ type: 'integer' }) }) })
          ]
        }
      ]
    })

    expect(check(draft)).toEqual([])
  })

  it('reports a repeated pattern before the check of apitool', () => {
    const patternProperties = [{ pattern: '^x', schema: schema({ type: 'string' }) }, { pattern: '^x', schema: schema({ type: 'string' }) }]

    expect(locations(validDraft({ input: [bodyItem('abc', { type: 'object', patternProperties })] }))).toEqual([
      'input.body.abc.schema.patternProperties.^x'
    ])
  })

  it.each<{ name: string; draft: SpecDraft; expected: string }>([
    { name: 'min_above_max_properties', draft: validDraft({ input: [bodyItem('abc', { type: 'object', minProperties: '3', maxProperties: '1' })] }), expected: 'input.body.abc.schema.maxProperties' },
    { name: 'const_beside_enum', draft: validDraft({ input: [bodyItem('abc', { type: 'string', const: 'aaa', enum: ['aaa'] })] }), expected: 'input.body.abc.schema.const' },
    { name: 'not_of_any', draft: validDraft({ input: [bodyItem('abc', { type: 'not', not: schema({ type: 'any' }) })] }), expected: 'input.body.abc.schema' },
    { name: 'root_item_under_query', draft: validDraft({ input: [{ location: 'query', items: [item('$root')] }] }), expected: 'input.query.$root' }
  ])('reports the location of the key: $name', ({ draft, expected }) => {
    expect(locations(draft)).toContain(expected)
  })
})
