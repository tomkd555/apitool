import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSpec } from '@apitool/core/load'
import { check } from '../../../../src/shared/spec/check'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { toYaml } from '../../../../src/shared/spec/toYaml'
import type { SchemaDraft, SpecDraft } from '../../../../src/shared/spec/draft'
import { item, response, rule, schema, validDraft } from './helpers'

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../../tests/fixtures/specs/${name}.yaml`, import.meta.url)), 'utf8')

const bodyItem = (name: string, fields: Partial<SchemaDraft>, required: boolean | null = true) => ({
  location: 'body' as const,
  items: [item(name, { required, schema: schema(fields) })]
})

const int64 = (fields: Partial<SchemaDraft>): Partial<SchemaDraft> => ({ type: 'integer', format: 'int64', ...fields })

describe('fromYaml of the fixtures with the media types and int64', () => {
  it.each(['response.media', 'response.mixed', 'request.multipart', 'request.binary', 'numbers.int64'])(
    'gives the spec apitool reads from the file: %s',
    (name) => {
      const result = fromYaml(fixture(name))
      if (!result.ok) throw new Error(JSON.stringify(result.problems))

      expect(parseSpec(toYaml(result.draft))).toEqual(parseSpec(fixture(name)))
    }
  )

  it('keeps every digit of the int64 bounds, the members and the const as text', () => {
    const result = fromYaml(fixture('numbers.int64'))
    if (!result.ok) throw new Error(JSON.stringify(result.problems))
    const body = result.draft.input.find((location) => location.location === 'body')?.items ?? []
    const schemaOf = (name: string): SchemaDraft => body.find((entry) => entry.name === name)?.schema ?? schema({})

    expect(schemaOf('amount')).toMatchObject({ minimum: '-9223372036854775808', maximum: '9223372036854775807' })
    expect(schemaOf('limit').maximum).toBe('9007199254740993')
    expect(schemaOf('kind').enum).toEqual(['1', '9223372036854775807'])
    expect(schemaOf('step').exclusiveMinimum).toBe('9007199254740990')
    expect(schemaOf('marker').const).toBe('9007199254740993')
  })

  it('writes the digits of the int64 fixture back unchanged', () => {
    const result = fromYaml(fixture('numbers.int64'))
    if (!result.ok) throw new Error(JSON.stringify(result.problems))

    expect(toYaml(result.draft)).toContain('minimum: -9223372036854775808')
    expect(toYaml(result.draft)).toContain('const: 9007199254740993')
  })
})

describe('fromYaml of toYaml of a draft with the media types and int64', () => {
  it.each<{ name: string; fields: Partial<SpecDraft> }>([
    { name: 'request_multipart', fields: { method: 'POST', requestContentType: 'multipart/form-data', input: [bodyItem('abc', { type: 'string', format: 'binary' })] } },
    { name: 'request_octet_stream', fields: { method: 'PUT', requestContentType: 'application/octet-stream', input: [bodyItem('$root', { type: 'string', format: 'binary' })] } },
    { name: 'response_text_plain', fields: { output: { accepted: { ...response('200'), contentType: 'text/plain' }, rejected: response('400') } } },
    { name: 'response_octet_stream', fields: { output: { accepted: { ...response('200', { type: 'string', format: 'binary' }), contentType: 'application/octet-stream' }, rejected: response('400') } } },
    {
      name: 'rule_response_text_plain',
      fields: { rules: [rule({ response: { ...response('409'), contentType: 'text/plain' } })] }
    },
    { name: 'int64_bounds', fields: { input: [bodyItem('abc', int64({ minimum: '-9223372036854775808', maximum: '9223372036854775807' }))] } },
    { name: 'int64_exclusive_bounds', fields: { input: [bodyItem('abc', int64({ exclusiveMinimum: '9007199254740993', exclusiveMaximum: '9223372036854775807' }))] } },
    { name: 'int64_enum', fields: { input: [bodyItem('abc', int64({ enum: ['1', '9007199254740993', '-9223372036854775808'] }))] } },
    { name: 'int64_const', fields: { input: [bodyItem('abc', int64({ const: '9223372036854775807' }))] } },
    {
      name: 'int64_when',
      fields: {
        input: [{ location: 'query', items: [item('abc', { required: false, schema: schema(int64({})) })] }],
        rules: [rule({ when: [{ item: 'abc', value: '9007199254740993', kind: 'number' }] })]
      }
    }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft(fields)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it('reads the digits of a when entry of a rule as a number', () => {
    const text = [
      'endpoint: abc',
      'method: GET',
      'path: /abc',
      'input:',
      '  query:',
      '    abc:',
      '      required: false',
      '      schema: { type: integer, format: int64 }',
      'rules:',
      '  - id: def',
      '    when: { abc: 9223372036854775807 }',
      '    require: [abc]',
      'output:',
      '  accepted: { status: 200 }',
      '  rejected: { status: 400 }'
    ].join('\n')
    const result = fromYaml(text)

    expect(result.ok && result.draft.rules[0].when).toEqual([{ item: 'abc', value: '9223372036854775807', kind: 'number' }])
  })
})

describe('check of a draft with the media types and int64', () => {
  const locations = (draft: SpecDraft): string[] => check(draft).map((error) => error.location)

  it('returns no error for a draft with the media types and int64 that apitool accepts', () => {
    const draft = validDraft({
      method: 'POST',
      requestContentType: 'multipart/form-data',
      input: [bodyItem('abc', { type: 'string', format: 'binary' })],
      output: {
        accepted: { ...response('200', { type: 'string', format: 'binary' }), contentType: 'application/octet-stream' },
        rejected: { ...response('400'), contentType: 'text/plain' }
      }
    })

    expect(check(draft)).toEqual([])
    expect(check(validDraft({ input: [{ location: 'query', items: [item('abc', { schema: schema(int64({ maximum: '9223372036854775807' })) })] }] }))).toEqual([])
  })

  it.each<{ name: string; draft: SpecDraft; expected: string }>([
    { name: 'multipart_without_a_body', draft: validDraft({ requestContentType: 'multipart/form-data' }), expected: 'requestContentType' },
    { name: 'octet_stream_without_a_body', draft: validDraft({ requestContentType: 'application/octet-stream' }), expected: 'requestContentType' },
    {
      name: 'text_plain_with_an_integer_schema',
      draft: validDraft({ output: { accepted: { ...response('200', { type: 'integer' }), contentType: 'text/plain' }, rejected: response('400') } }),
      expected: 'output.accepted.schema'
    },
    {
      name: 'octet_stream_with_an_object_schema',
      draft: validDraft({ output: { accepted: { ...response('200', { type: 'object' }), contentType: 'application/octet-stream' }, rejected: response('400') } }),
      expected: 'output.accepted.schema'
    },
    {
      name: 'int64_maximum_above_the_range',
      draft: validDraft({ input: [bodyItem('abc', int64({ maximum: '9223372036854775808' }))] }),
      expected: 'input.body.abc.schema.maximum'
    },
    {
      name: 'int64_const_below_the_range',
      draft: validDraft({ input: [bodyItem('abc', int64({ const: '-9223372036854775809' }))] }),
      expected: 'input.body.abc.schema.const'
    },
    {
      name: 'integer_maximum_above_a_double_without_int64',
      draft: validDraft({ input: [bodyItem('abc', { type: 'integer', maximum: '9007199254740993' })] }),
      expected: 'input.body.abc.schema.maximum'
    }
  ])('reports the location of the key: $name', ({ draft, expected }) => {
    expect(locations(draft)).toContain(expected)
  })
})
