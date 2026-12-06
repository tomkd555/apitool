import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSpec } from '@apitool/core/load'
import { check } from '../../../../src/shared/spec/check'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { toYaml } from '../../../../src/shared/spec/toYaml'
import type { SpecDraft } from '../../../../src/shared/spec/draft'
import { item, schema, validDraft } from './helpers'

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../../tests/fixtures/specs/${name}.yaml`, import.meta.url)), 'utf8')

const bodyItem = (name: string, fields: Parameters<typeof schema>[0]) => ({ location: 'body' as const, items: [item(name, { schema: schema(fields) })] })
const object = schema({ type: 'object', properties: [{ name: 'abc', schema: schema({ type: 'string' }) }], required: ['abc'] })
const other = schema({ type: 'object', properties: [{ name: 'def', schema: schema({ type: 'string' }) }], required: ['def'] })

describe('fromYaml of the fixtures of definitions and composition', () => {
  it.each(['definitions.reuse', 'composition.forms'])('reads the file without a problem: %s', (name) => {
    expect(fromYaml(fixture(name))).toMatchObject({ ok: true })
  })

  it.each(['definitions.reuse', 'composition.forms'])('gives the spec apitool reads from the file: %s', (name) => {
    const result = fromYaml(fixture(name))
    if (!result.ok) throw new Error(JSON.stringify(result.problems))

    expect(parseSpec(toYaml(result.draft))).toEqual(parseSpec(fixture(name)))
  })
})

describe('fromYaml of toYaml of a draft with definitions and composition', () => {
  it.each<{ name: string; fields: Partial<SpecDraft> }>([
    { name: 'definitions', fields: { definitions: [{ name: 'Abc', schema: object }, { name: 'Def', schema: schema({ type: 'string', title: 'aaa' }) }] } },
    { name: 'ref', fields: { input: [bodyItem('ghi', { type: '$ref', ref: 'Abc' })] } },
    { name: 'ref_with_keys_beside', fields: { input: [bodyItem('ghi', { type: '$ref', ref: 'Abc', nullable: true, title: 'aaa', description: 'bbb', default: '{"abc":"ccc"}', example: '{"abc":"ddd"}', deprecated: true, readOnly: true, writeOnly: false })] } },
    { name: 'ref_not_chosen', fields: { input: [bodyItem('ghi', { type: '$ref' })] } },
    { name: 'all_of', fields: { input: [bodyItem('ghi', { type: 'allOf', members: [schema({ type: '$ref', ref: 'Abc' }), object], nullable: false, description: 'aaa' })] } },
    { name: 'any_of', fields: { input: [bodyItem('ghi', { type: 'anyOf', members: [schema({ type: 'integer', minimum: '1' }), schema({ type: 'string', pattern: '^a$', examples: { valid: 'a', invalid: 'b' } })] })] } },
    { name: 'one_of_without_members', fields: { input: [bodyItem('ghi', { type: 'oneOf' })] } },
    {
      name: 'one_of_with_discriminator',
      fields: {
        input: [
          bodyItem('ghi', {
            type: 'oneOf',
            members: [schema({ type: '$ref', ref: 'Abc' }), schema({ type: '$ref', ref: 'Def' })],
            discriminator: { propertyName: 'kind', mapping: [{ key: 'a', ref: 'Abc' }, { key: 'b', ref: 'Abc' }, { key: 'c', ref: 'Def' }] },
            nullable: true
          })
        ]
      }
    },
    { name: 'discriminator_without_rows', fields: { input: [bodyItem('ghi', { type: 'oneOf', discriminator: { propertyName: '', mapping: [{ key: '', ref: '' }] } })] } },
    { name: 'composition_in_array_and_property', fields: { input: [bodyItem('ghi', { type: 'array', items: schema({ type: 'anyOf', members: [object, object] }) })] } }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft(fields)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it('writes definitions before input and the key of the form first', () => {
    const draft = validDraft({
      definitions: [{ name: 'Abc', schema: object }],
      input: [bodyItem('ghi', { type: '$ref', ref: 'Abc', nullable: true, description: 'aaa' })]
    })

    expect(toYaml(draft)).toContain('definitions:\n  Abc:\n    type: object\n')
    expect(toYaml(draft).indexOf('definitions:')).toBeLessThan(toYaml(draft).indexOf('input:'))
    expect(toYaml(draft)).toContain('        $ref: "#/definitions/Abc"\n        nullable: true\n        description: aaa\n')
  })
})

describe('fromYaml of a file with the keys of composition outside their place', () => {
  const body = (schemaText: string): string =>
    ['endpoint: abc', 'method: GET', 'path: /abc', 'input:', '  body:', '    ghi:', '      schema:', schemaText].join('\n')

  it.each([
    { name: 'type_beside_ref', text: '        type: string\n        $ref: "#/definitions/Abc"', location: 'input.body.ghi.schema.$ref' },
    { name: 'minimum_beside_all_of', text: '        allOf: []\n        minimum: 1', location: 'input.body.ghi.schema.minimum' },
    { name: 'discriminator_beside_any_of', text: '        anyOf: []\n        discriminator: {}', location: 'input.body.ghi.schema.discriminator' },
    { name: 'reference_outside_definitions', text: '        $ref: "#/components/Abc"', location: 'input.body.ghi.schema.$ref' }
  ])('returns a problem at the key: $name', ({ text, location }) => {
    const result = fromYaml(body(text))

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.problems.map((problem) => problem.location)).toContain(location)
  })
})

describe('check of a draft with definitions and composition', () => {
  const locations = (draft: SpecDraft): string[] => check(draft).map((error) => error.location)

  it('returns no error for a draft that apitool accepts', () => {
    const draft = validDraft({
      definitions: [{ name: 'Abc', schema: object }],
      input: [bodyItem('ghi', { type: 'allOf', members: [schema({ type: '$ref', ref: 'Abc' }), other] })]
    })

    expect(check(draft)).toEqual([])
  })

  it.each<{ name: string; draft: SpecDraft; expected: string }>([
    { name: 'definition_name_in_lower_case', draft: validDraft({ definitions: [{ name: 'abc', schema: object }] }), expected: 'definitions.abc' },
    { name: 'ref_to_a_missing_definition', draft: validDraft({ input: [bodyItem('ghi', { type: '$ref', ref: 'Abc' })] }), expected: 'input.body.ghi.schema.$ref' },
    { name: 'all_of_with_one_member', draft: validDraft({ input: [bodyItem('ghi', { type: 'allOf', members: [object] })] }), expected: 'input.body.ghi.schema.allOf' },
    { name: 'all_of_member_without_object', draft: validDraft({ input: [bodyItem('ghi', { type: 'allOf', members: [object, schema({ type: 'string' })] })] }), expected: 'input.body.ghi.schema.allOf[1]' },
    {
      name: 'mapping_to_a_non_member',
      draft: validDraft({
        definitions: [{ name: 'Abc', schema: object }, { name: 'Def', schema: object }],
        input: [
          bodyItem('ghi', {
            type: 'oneOf',
            members: [schema({ type: '$ref', ref: 'Abc' }), schema({ type: '$ref', ref: 'Def' })],
            discriminator: { propertyName: 'abc', mapping: [{ key: 'a', ref: 'Abc' }, { key: 'b', ref: 'Def' }, { key: 'c', ref: 'Xyz' }] }
          })
        ]
      }),
      expected: 'input.body.ghi.schema.discriminator.mapping.c'
    }
  ])('reports the location of the key: $name', ({ draft, expected }) => {
    expect(locations(draft)).toContain(expected)
  })

  it.each<{ name: string; draft: SpecDraft; expected: string[] }>([
    { name: 'definition_names', draft: validDraft({ definitions: [{ name: 'Abc', schema: object }, { name: 'Abc', schema: object }] }), expected: ['definitions.Abc'] },
    {
      name: 'properties_of_a_member',
      draft: validDraft({
        input: [bodyItem('ghi', { type: 'anyOf', members: [schema({ type: 'object', properties: [{ name: 'abc', schema: schema({ type: 'string' }) }, { name: 'abc', schema: schema({ type: 'string' }) }] }), object] })]
      }),
      expected: ['input.body.ghi.schema.anyOf[0].properties.abc']
    },
    {
      name: 'mapping_keys',
      draft: validDraft({
        input: [bodyItem('ghi', { type: 'oneOf', members: [object, object], discriminator: { propertyName: 'abc', mapping: [{ key: 'a', ref: 'Abc' }, { key: 'a', ref: 'Abc' }] } })]
      }),
      expected: ['input.body.ghi.schema.discriminator.mapping.a']
    },
    {
      name: 'properties_of_a_definition',
      draft: validDraft({ definitions: [{ name: 'Abc', schema: schema({ type: 'object', properties: [{ name: 'abc', schema: schema({ type: 'string' }) }, { name: 'abc', schema: schema({ type: 'string' }) }] }) }] }),
      expected: ['definitions.Abc.properties.abc']
    }
  ])('reports a repeated name before the check of apitool: $name', ({ draft, expected }) => {
    expect(locations(draft)).toEqual(expected)
  })
})
