import { describe, expect, it } from 'vitest'
import { emptyDraft } from '../../../../src/shared/spec/draft'
import { toYaml } from '../../../../src/shared/spec/toYaml'
import { item, response, rule, schema, validDraft } from './helpers'

const lines = (...rows: string[]): string => `${rows.join('\n')}\n`

describe('toYaml', () => {
  it.each([
    {
      name: 'empty draft writes the always-written keys',
      draft: emptyDraft(),
      expected: lines(
        'endpoint: ""',
        'method: ""',
        'path: ""',
        'output:',
        '  accepted:',
        '    status: ""',
        '    schema: {}',
        '  rejected:',
        '    status: ""',
        '    schema: {}'
      )
    },
    {
      name: 'combination and a location without an item',
      draft: validDraft({ combination: '3', input: [{ location: 'query', items: [] }] }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'combination: 3',
        'input:',
        '  query: {}',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'language and platform after combination',
      draft: validDraft({ combination: '2', language: 'python', platform: 'azure-functions' }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'combination: 2',
        'language: python',
        'platform: azure-functions',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'platform without language',
      draft: validDraft({ platform: 'aws-lambda' }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'platform: aws-lambda',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'item with required null leaves required out',
      draft: validDraft({ input: [{ location: 'body', items: [item('abc', { required: null })] }] }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'input:',
        '  body:',
        '    abc:',
        '      schema:',
        '        type: string',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'integer keywords follow the table order',
      draft: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc', {
                required: false,
                schema: schema({ type: 'integer', multipleOf: '5', exclusiveMaximum: '100', exclusiveMinimum: '0' })
              })
            ]
          }
        ]
      }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'input:',
        '  body:',
        '    abc:',
        '      required: false',
        '      schema:',
        '        type: integer',
        '        exclusiveMinimum: 0',
        '        exclusiveMaximum: 100',
        '        multipleOf: 5',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'string keywords with an enum and a format',
      draft: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc', { schema: schema({ type: 'string', enum: ['a', 'true'], format: 'date' }) })
            ]
          }
        ]
      }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'input:',
        '  body:',
        '    abc:',
        '      required: true',
        '      schema:',
        '        type: string',
        '        enum:',
        '          - a',
        '          - "true"',
        '        format: date',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'item examples stand beside the schema and nested examples inside it',
      draft: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc', {
                schema: schema({ type: 'string', pattern: '^a$' }),
                examples: { valid: 'a', invalid: 'b' }
              }),
              item('def', {
                schema: schema({
                  type: 'object',
                  properties: [
                    { name: 'ghi', schema: schema({ type: 'string', pattern: '^a$', examples: { valid: 'a', invalid: 'b' } }) }
                  ],
                  required: ['ghi']
                })
              })
            ]
          }
        ]
      }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'input:',
        '  body:',
        '    abc:',
        '      required: true',
        '      schema:',
        '        type: string',
        '        pattern: ^a$',
        '      examples:',
        '        valid: a',
        '        invalid: b',
        '    def:',
        '      required: true',
        '      schema:',
        '        type: object',
        '        properties:',
        '          ghi:',
        '            type: string',
        '            pattern: ^a$',
        '            examples:',
        '              valid: a',
        '              invalid: b',
        '        required:',
        '          - ghi',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'array writes items before its bounds',
      draft: validDraft({
        output: {
          accepted: response('200', {
            type: 'array',
            maxItems: '3',
            minItems: '1',
            items: schema({ type: 'boolean' })
          }),
          rejected: response('400')
        }
      }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: array',
        '      items:',
        '        type: boolean',
        '      minItems: 1',
        '      maxItems: 3',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'rule with each when kind, a list and a response',
      draft: validDraft({
        rules: [
          rule({
            id: 'abc',
            when: [
              { item: 'a', value: 'x', kind: 'string' },
              { item: 'b', value: '5', kind: 'number' },
              { item: 'c', value: 'false', kind: 'boolean' }
            ],
            require: ['d'],
            forbid: ['e', 'f'],
            response: response('409')
          }),
          rule({ id: 'def' })
        ]
      }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'rules:',
        '  - id: abc',
        '    when:',
        '      a: x',
        '      b: 5',
        '      c: false',
        '    require:',
        '      - d',
        '    forbid:',
        '      - e',
        '      - f',
        '    response:',
        '      status: 409',
        '      schema:',
        '        type: string',
        '  - id: def',
        '    when: {}',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    },
    {
      name: 'empty pattern is written as an empty string',
      draft: validDraft({ input: [{ location: 'body', items: [item('abc', { schema: schema({ type: 'string', pattern: '' }) })] }] }),
      expected: lines(
        'endpoint: abc',
        'method: GET',
        'path: /abc',
        'input:',
        '  body:',
        '    abc:',
        '      required: true',
        '      schema:',
        '        type: string',
        '        pattern: ""',
        'output:',
        '  accepted:',
        '    status: 200',
        '    schema:',
        '      type: string',
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string'
      )
    }
  ])('returns $name', ({ draft, expected }) => {
    expect(toYaml(draft)).toBe(expected)
  })

  it.each([
    { name: 'true', value: 'true', expected: 'path: "true"' },
    { name: 'null', value: 'null', expected: 'path: "null"' },
    { name: 'integer_text', value: '5', expected: 'path: "5"' },
    { name: 'mapping_text', value: 'a: b', expected: 'path: "a: b"' },
    { name: 'line_feed_inside', value: 'a\nb', expected: 'path: "a\\nb"' },
    { name: 'plain_text', value: 'abc', expected: 'path: abc' }
  ])('returns a string as the YAML that reads back the same string: $name', ({ value, expected }) => {
    const text = toYaml(validDraft({ path: value }))

    expect(text.split('\n')[2]).toBe(expected)
  })

  it.each([
    { name: 'integer', value: '18', expected: 'status: 18' },
    { name: 'negative_fraction', value: '-1.5', expected: 'status: -1.5' },
    { name: 'exponent', value: '1e3', expected: 'status: 1e3' },
    { name: 'trailing_dot', value: '1.', expected: 'status: 1.' },
    { name: 'leading_dot', value: '.5', expected: 'status: .5' },
    { name: 'leading_plus', value: '+5', expected: 'status: +5' },
    { name: 'trailing_zero', value: '0.10', expected: 'status: 0.10' },
    { name: 'beyond_safe_integer', value: '9007199254740993', expected: 'status: 9007199254740993' },
    { name: 'letters', value: 'abc', expected: 'status: abc' },
    { name: 'hexadecimal', value: '0x10', expected: 'status: "0x10"' },
    { name: 'infinity', value: '.inf', expected: 'status: ".inf"' },
    { name: 'comma', value: '1,5', expected: 'status: 1,5' },
    { name: 'empty', value: '', expected: 'status: ""' }
  ])('returns numeric text as the scalar the pattern allows: $name', ({ value, expected }) => {
    const text = toYaml(validDraft({ output: { accepted: response(value), rejected: response('400') } }))

    expect(text.split('\n')[5]).toBe(`    ${expected}`)
  })

  it('returns a text that ends with one line feed', () => {
    const text = toYaml(emptyDraft())

    expect(text.endsWith('}\n')).toBe(true)
    expect(text.endsWith('\n\n')).toBe(false)
  })
})

describe('toYaml of a title', () => {
  const body = (fields: Parameters<typeof schema>[0]): string =>
    toYaml(validDraft({ input: [{ location: 'body', items: [item('abc', { schema: schema(fields) })] }] }))

  it.each([
    {
      name: 'a title after the type',
      fields: { type: 'integer' as const, title: 'あああ', minimum: '1' },
      expected: lines('      schema:', '        type: integer', '        title: あああ', '        minimum: 1')
    },
    {
      name: 'no key for an empty title',
      fields: { type: 'integer' as const, title: '', minimum: '1' },
      expected: lines('      schema:', '        type: integer', '        minimum: 1')
    },
    {
      name: 'a title of digits in quotes',
      fields: { type: 'boolean' as const, title: '123' },
      expected: lines('      schema:', '        type: boolean', '        title: "123"')
    },
    {
      name: 'the titles of an array and of its element',
      fields: { type: 'array' as const, title: 'あああ', items: schema({ type: 'string', title: 'いいい' }) },
      expected: lines(
        '      schema:',
        '        type: array',
        '        title: あああ',
        '        items:',
        '          type: string',
        '          title: いいい'
      )
    }
  ])('writes $name', ({ fields, expected }) => {
    expect(body(fields)).toContain(expected)
  })
})
