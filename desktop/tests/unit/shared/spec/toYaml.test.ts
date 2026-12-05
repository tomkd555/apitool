import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'
import { emptyDraft, emptyScheme } from '../../../../src/shared/spec/draft'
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
        '  rejected:',
        '    status: ""'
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

    expect(text.endsWith('""\n')).toBe(true)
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

describe('toYaml of the keys for documents, values and other properties', () => {
  const body = (fields: Parameters<typeof schema>[0]): string =>
    toYaml(validDraft({ input: [{ location: 'body', items: [item('abc', { schema: schema(fields) })] }] }))

  it.each([
    {
      name: 'a description after the title',
      fields: { type: 'string' as const, title: 'あああ', description: 'いいい', minLength: '1' },
      expected: lines('        type: string', '        title: あああ', '        description: いいい', '        minLength: 1')
    },
    {
      name: 'the members and the format of a number after its bounds',
      fields: { type: 'integer' as const, minimum: '1', enum: ['1', '2'], format: 'int32' },
      expected: lines('        type: integer', '        minimum: 1', '        enum:', '          - 1', '          - 2', '        format: int32')
    },
    {
      name: 'a format outside the validators',
      fields: { type: 'string' as const, format: 'email' },
      expected: lines('        type: string', '        format: email')
    },
    {
      name: 'uniqueItems after the counts',
      fields: { type: 'array' as const, items: schema({ type: 'string' }), maxItems: '3', uniqueItems: true },
      expected: lines('        type: array', '        items:', '          type: string', '        maxItems: 3', '        uniqueItems: true')
    },
    {
      name: 'false for other properties',
      fields: { type: 'object' as const, additionalProperties: false },
      expected: lines('        type: object', '        additionalProperties: false')
    },
    {
      name: 'the schema of other properties',
      fields: { type: 'object' as const, additionalProperties: schema({ type: 'string', minLength: '1' }) },
      expected: lines('        type: object', '        additionalProperties:', '          type: string', '          minLength: 1')
    },
    {
      name: 'nullable, the values and the marks after the keywords of the type',
      fields: {
        type: 'string' as const,
        maxLength: '5',
        nullable: true,
        default: 'abc',
        example: 'def',
        deprecated: true,
        readOnly: false,
        writeOnly: true
      },
      expected: lines(
        '        maxLength: 5',
        '        nullable: true',
        '        default: abc',
        '        example: def',
        '        deprecated: true',
        '        readOnly: false',
        '        writeOnly: true'
      )
    },
    {
      name: 'the value of a string that reads as a number in quotes',
      fields: { type: 'string' as const, default: '5' },
      expected: lines('        type: string', '        default: "5"')
    },
    {
      name: 'the value of a number as typed',
      fields: { type: 'number' as const, default: '1.50' },
      expected: lines('        type: number', '        default: 1.50')
    },
    {
      name: 'the value of an object as its JSON',
      fields: { type: 'object' as const, default: '{"a":[1,null]}' },
      expected: lines('        type: object', '        default: {"a":[1,null]}')
    },
    {
      name: 'the value of a boolean',
      fields: { type: 'boolean' as const, example: 'true' },
      expected: lines('        type: boolean', '        example: true')
    },
    {
      name: 'a JSON string for any type',
      fields: { type: 'any' as const, example: '"abc"' },
      expected: lines('        type: any', '        example: "abc"')
    }
  ])('writes $name', ({ fields, expected }) => {
    expect(body(fields)).toContain(expected)
  })

  it('writes a text that is no JSON as a string', () => {
    const text = body({ type: 'array', items: schema({ type: 'string' }), default: '[1,' })

    expect(parseDocument(text).toJS().input.body.abc.schema.default).toBe('[1,')
  })

  it('writes the description and the mark of an item before its schema', () => {
    const text = toYaml(validDraft({ input: [{ location: 'query', items: [item('abc', { description: 'あああ', deprecated: true })] }] }))

    expect(text).toContain(lines('    abc:', '      required: true', '      description: あああ', '      deprecated: true', '      schema:'))
  })
})

describe('toYaml of the responses beside accepted and rejected', () => {
  it('writes each other response under its name after rejected', () => {
    const text = toYaml(
      validDraft({
        output: {
          accepted: response('200'),
          rejected: response('400'),
          others: [
            { name: 'not_found', ...response('404', { type: 'boolean' }) },
            { name: 'gone', ...response('410', { type: 'integer' }) }
          ]
        }
      })
    )

    expect(text).toContain(
      lines(
        '  rejected:',
        '    status: 400',
        '    schema:',
        '      type: string',
        '  not_found:',
        '    status: 404',
        '    schema:',
        '      type: boolean',
        '  gone:',
        '    status: 410',
        '    schema:',
        '      type: integer'
      )
    )
  })
})

describe('toYaml of the keys of a response', () => {
  const accepted = (fields: object): string => toYaml(validDraft({ output: { accepted: { ...response('201'), ...fields }, rejected: response('400') } }))

  it.each([
    {
      name: 'the content type and the headers between the status and the schema',
      fields: {
        contentType: 'application/problem+json',
        headers: [
          { name: 'X-Count', required: true, schema: schema({ type: 'integer' }) },
          { name: 'X-Trace', required: null, schema: schema({ type: 'string' }) }
        ]
      },
      expected: lines(
        '  accepted:',
        '    status: 201',
        '    contentType: application/problem+json',
        '    headers:',
        '      X-Count:',
        '        required: true',
        '        schema:',
        '          type: integer',
        '      X-Trace:',
        '        schema:',
        '          type: string',
        '    schema:',
        '      type: string',
        '  rejected:'
      )
    },
    {
      name: 'no schema key for a response whose schema has no type',
      fields: { schema: schema({}) },
      expected: lines('  accepted:', '    status: 201', '  rejected:')
    },
    {
      name: 'the status default as a word',
      fields: { status: 'default' },
      expected: lines('  accepted:', '    status: default', '    schema:')
    }
  ])('writes $name', ({ fields, expected }) => {
    expect(accepted(fields)).toContain(expected)
  })
})

describe('toYaml of the keys of the endpoint for the documents and of security', () => {
  const scheme = (fields: object) => ({ ...emptyScheme(), ...fields })

  it.each([
    {
      name: 'the keys for the documents between the path and the combination',
      draft: validDraft({ summary: 'aaa', description: 'bbb', tags: ['ccc', 'ddd'], deprecated: true, combination: '3' }),
      expected: lines('path: /abc', 'summary: aaa', 'description: bbb', 'tags:', '  - ccc', '  - ddd', 'deprecated: true', 'combination: 3')
    },
    { name: 'the mark deprecated as false', draft: validDraft({ deprecated: false }), expected: lines('path: /abc', 'deprecated: false', 'output:') },
    {
      name: 'the description of a response after its status',
      draft: validDraft({ output: { accepted: { ...response('200'), description: 'eee' }, rejected: response('400') } }),
      expected: lines('  accepted:', '    status: 200', '    description: eee', '    schema:')
    },
    {
      name: 'an API key',
      draft: validDraft({ security: [scheme({ id: 'k', type: 'apiKey', in: 'header', name: 'X-Key' })] }),
      expected: lines('security:', '  - id: k', '    type: apiKey', '    in: header', '    name: X-Key', 'output:')
    },
    {
      name: 'an HTTP scheme',
      draft: validDraft({ security: [scheme({ id: 'h', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })] }),
      expected: lines('security:', '  - id: h', '    type: http', '    scheme: bearer', '    bearerFormat: JWT', 'output:')
    },
    {
      name: 'an OpenID Connect scheme',
      draft: validDraft({ security: [scheme({ id: 'c', type: 'openIdConnect', openIdConnectUrl: 'https://a.example/c', scopes: ['read'] })] }),
      expected: lines('security:', '  - id: c', '    type: openIdConnect', '    openIdConnectUrl: https://a.example/c', '    scopes:', '      - read', 'output:')
    },
    {
      name: 'the flows of an OAuth 2.0 scheme with their URLs and scopes',
      draft: validDraft({
        security: [
          scheme({
            id: 'o',
            type: 'oauth2',
            flows: [
              { name: 'password', authorizationUrl: '', tokenUrl: 'https://a.example/t', refreshUrl: '', scopes: [] },
              {
                name: 'authorizationCode',
                authorizationUrl: 'https://a.example/a',
                tokenUrl: 'https://a.example/t',
                refreshUrl: 'https://a.example/r',
                scopes: [
                  { name: 'read', description: 'aaa' },
                  { name: 'write', description: '' }
                ]
              }
            ],
            scopes: ['read']
          })
        ]
      }),
      expected: lines(
        'security:',
        '  - id: o',
        '    type: oauth2',
        '    flows:',
        '      password:',
        '        tokenUrl: https://a.example/t',
        '        scopes: {}',
        '      authorizationCode:',
        '        authorizationUrl: https://a.example/a',
        '        tokenUrl: https://a.example/t',
        '        refreshUrl: https://a.example/r',
        '        scopes:',
        '          read: aaa',
        '          write: ""',
        '    scopes:',
        '      - read',
        'output:'
      )
    },
    { name: 'the id and the type of a new scheme', draft: validDraft({ security: [scheme({})] }), expected: lines('security:', '  - id: ""', '    type: ""', 'output:') }
  ])('writes $name', ({ draft, expected }) => {
    expect(toYaml(draft)).toContain(expected)
  })

  it('writes none of these keys for a draft without them', () => {
    expect(toYaml(validDraft())).not.toMatch(/^(summary|description|tags|deprecated|security):/m)
  })
})

describe('toYaml of the style of an item and of the form of the request body', () => {
  it.each([
    {
      name: 'the style of an item before its schema',
      draft: validDraft({ input: [{ location: 'query', items: [item('abc', { required: false, style: 'csv', schema: schema({ type: 'array', items: schema({ type: 'string' }) }) })] }] }),
      expected: lines('    abc:', '      required: false', '      style: csv', '      schema:', '        type: array')
    },
    {
      name: 'the form of the request body between the path and the combination',
      draft: validDraft({ requestContentType: 'application/x-www-form-urlencoded', combination: '3' }),
      expected: lines('path: /abc', 'requestContentType: application/x-www-form-urlencoded', 'combination: 3')
    }
  ])('writes $name', ({ draft, expected }) => {
    expect(toYaml(draft)).toContain(expected)
  })

  it('writes neither key for a draft without them', () => {
    expect(toYaml(validDraft({ input: [{ location: 'query', items: [item('abc')] }] }))).not.toMatch(/style:|requestContentType:/)
  })
})
