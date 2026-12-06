import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSpec } from '@apitool/core/load'
import { emptyDraft, emptyScheme, type SpecDraft } from '../../../../src/shared/spec/draft'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { toYaml } from '../../../../src/shared/spec/toYaml'
import { item, response, rule, schema, validDraft } from './helpers'

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../../tests/fixtures/specs/${name}.yaml`, import.meta.url)), 'utf8')

function read(text: string): SpecDraft {
  const result = fromYaml(text)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.draft
}

const filled: SpecDraft = {
  endpoint: 'abc',
  method: 'PATCH',
  path: '/abc/{def}',
  combination: '3',
  input: [
    { location: 'path', items: [item('def', { schema: schema({ type: 'string', format: 'uuid' }) })] },
    {
      location: 'query',
      items: [
        item('ghi', {
          required: false,
          schema: schema({
            type: 'number',
            minimum: '-1.5',
            maximum: '1.5',
            exclusiveMinimum: '-2',
            exclusiveMaximum: '2',
            multipleOf: '0.5'
          })
        }),
        item('jkl', { required: null, schema: schema({ type: 'integer', minimum: '0', maximum: '9' }) })
      ]
    },
    { location: 'header', items: [] },
    {
      location: 'body',
      items: [
        item('mno', { schema: schema({ type: 'string', minLength: '1', maxLength: '5' }) }),
        item('pqr', { required: false, schema: schema({ type: 'string', enum: ['a', 'b'] }) }),
        item('stu', {
          schema: schema({ type: 'string', pattern: '^a$' }),
          examples: { valid: 'a', invalid: 'b' }
        }),
        item('vwx', { schema: schema({ type: 'boolean' }) }),
        item('yza', {
          schema: schema({
            type: 'array',
            minItems: '1',
            maxItems: '3',
            items: schema({ type: 'string', pattern: '^b$', examples: { valid: 'b', invalid: 'c' } })
          })
        }),
        item('bcd', {
          schema: schema({
            type: 'object',
            properties: [
              { name: 'efg', schema: schema({ type: 'integer' }) },
              { name: 'hij', schema: schema({ type: 'string', format: 'date-time' }) }
            ],
            required: ['hij', 'efg']
          })
        })
      ]
    }
  ],
  rules: [
    rule({
      id: 'abc',
      when: [
        { item: 'pqr', value: 'a', kind: 'string' },
        { item: 'jkl', value: '5', kind: 'number' },
        { item: 'vwx', value: 'true', kind: 'boolean' }
      ],
      require: ['mno'],
      forbid: ['stu'],
      response: response('409', { type: 'object', properties: [{ name: 'abc', schema: schema({ type: 'string' }) }] })
    }),
    rule({ id: 'def', when: [{ item: 'vwx', value: 'false', kind: 'boolean' }], forbid: ['stu'] })
  ],
  output: { accepted: response('201', { type: 'boolean' }), rejected: response('422') }
}

const duplicates: SpecDraft = validDraft({
  input: [
    {
      location: 'body',
      items: [
        item('abc'),
        item('abc', { required: false }),
        item('def', {
          schema: schema({
            type: 'object',
            properties: [
              { name: 'ghi', schema: schema({ type: 'string' }) },
              { name: 'ghi', schema: schema({ type: 'integer' }) }
            ]
          })
        })
      ]
    }
  ],
  rules: [
    rule({
      when: [
        { item: 'abc', value: 'a', kind: 'string' },
        { item: 'abc', value: 'b', kind: 'string' }
      ],
      forbid: ['abc']
    })
  ]
})

const awkward = [
  { id: 'empty', value: '' },
  { id: 'true', value: 'true' },
  { id: 'null', value: 'null' },
  { id: 'integer', value: '5' },
  { id: 'exponent', value: '1e3' },
  { id: 'tilde', value: '~' },
  { id: 'mapping', value: 'a: b' },
  { id: 'comment', value: '# x' },
  { id: 'list_marker', value: '- a' },
  { id: 'single_quote', value: "'" },
  { id: 'double_quote', value: '"' },
  { id: 'open_brace', value: '{' },
  { id: 'flow_list', value: '[x]' },
  { id: 'anchor', value: '&a' },
  { id: 'alias', value: '*a' },
  { id: 'tag', value: '!t' },
  { id: 'literal_marker', value: '|' },
  { id: 'folded_marker', value: '>' },
  { id: 'directive', value: '%' },
  { id: 'at_sign', value: '@' },
  { id: 'leading_space', value: ' a' },
  { id: 'trailing_space', value: 'a ' },
  { id: 'line_feed_inside', value: 'a\nb' },
  { id: 'tab', value: 'a\tb' },
  { id: 'trailing_colon', value: 'a:' },
  { id: 'merge_key', value: '<<' },
  { id: 'non_ascii', value: 'é😀' }
]

function withText(value: string): SpecDraft {
  return validDraft({
    endpoint: value,
    path: value,
    input: [
      {
        location: 'body',
        items: [
          item(value, {
            schema: schema({
              type: 'object',
              properties: [{ name: value, schema: schema({ type: 'string', enum: [value], pattern: value }) }],
              required: [value]
            })
          })
        ]
      }
    ],
    rules: [
      rule({
        id: value,
        when: [{ item: value, value, kind: 'string' }],
        require: [value],
        forbid: [value]
      })
    ]
  })
}

describe('fromYaml of toYaml of a spec file', () => {
  it.each(['users.create', 'orders.update', 'conformance.cases', 'edge.cases'])(
    'gives the spec apitool reads from the file: %s',
    (name) => {
      const text = fixture(name)

      expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
    }
  )
})

describe('fromYaml of toYaml of a draft', () => {
  it.each([
    { name: 'empty_draft', draft: emptyDraft() },
    { name: 'every_field_filled', draft: filled },
    { name: 'language_and_platform', draft: { ...filled, language: 'java' as const, platform: 'azure-functions' as const } },
    { name: 'platform_only', draft: { ...emptyDraft(), platform: 'aws-lambda' as const } },
    { name: 'duplicate_names', draft: duplicates }
  ])('returns the same draft: $name', ({ draft }) => {
    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it.each(awkward)('returns the same draft for text in every place: $id', ({ value }) => {
    const draft = withText(value)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it.each([
    { name: 'integer', value: '18' },
    { name: 'negative_fraction', value: '-1.5' },
    { name: 'exponent', value: '1e3' },
    { name: 'trailing_dot', value: '1.' },
    { name: 'leading_dot', value: '.5' },
    { name: 'leading_plus', value: '+5' },
    { name: 'trailing_zero', value: '0.10' },
    { name: 'beyond_safe_integer', value: '9007199254740993' },
    { name: 'letters', value: 'abc' },
    { name: 'hexadecimal', value: '0x10' },
    { name: 'infinity', value: '.inf' },
    { name: 'comma', value: '1,5' }
  ])('returns the same numeric text: $name', ({ value }) => {
    const draft = validDraft({
      input: [{ location: 'body', items: [item('abc', { schema: schema({ type: 'number', minimum: value }) })] }],
      output: { accepted: response(value), rejected: response('400') }
    })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it.each([
    { name: 'number', value: '5', kind: 'number' as const },
    { name: 'boolean_true', value: 'true', kind: 'boolean' as const },
    { name: 'boolean_false', value: 'false', kind: 'boolean' as const },
    { name: 'string_like_number', value: '5', kind: 'string' as const },
    { name: 'string_like_boolean', value: 'true', kind: 'string' as const }
  ])('returns the same when value: $name', ({ value, kind }) => {
    const draft = validDraft({ rules: [rule({ when: [{ item: 'abc', value, kind }], forbid: ['def'] })] })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('parseSpec of toYaml of fromYaml of a file with number forms outside the plain decimal text', () => {
  const file = (rows: string[]): string =>
    `${[
      'endpoint: abc',
      'method: GET',
      'path: /abc',
      ...rows,
      'output:',
      '  accepted:',
      '    status: 200',
      '    schema: { type: string }',
      '  rejected:',
      '    status: 400',
      '    schema: { type: string }'
    ].join('\n')}\n`

  it.each([
    {
      name: 'hexadecimal_status',
      text: file([]).replace('status: 400', 'status: 0x190'),
      pick: (spec: ReturnType<typeof parseSpec>) => spec.output.rejected.status,
      expected: 400
    },
    {
      name: 'hexadecimal_min_length',
      text: file(['input:', '  body:', '    abc:', '      required: true', '      schema: { type: string, minLength: 0x1 }']),
      pick: (spec: ReturnType<typeof parseSpec>) => (spec.items[0]?.schema as { minLength?: number } | undefined)?.minLength,
      expected: 1
    },
    {
      name: 'hexadecimal_when_value',
      text: file([
        'input:',
        '  body:',
        '    abc: { required: true, schema: { type: integer } }',
        '    def: { required: false, schema: { type: string } }',
        'rules:',
        '  - id: aaa',
        '    when: { abc: 0x10 }',
        '    forbid: [def]'
      ]),
      pick: (spec: ReturnType<typeof parseSpec>) => spec.rules[0]?.when[0]?.value,
      expected: 16
    }
  ])('gives the number the file writes: $name', ({ text, pick, expected }) => {
    const original = parseSpec(text)

    expect(pick(original)).toBe(expected)
    expect(parseSpec(toYaml(read(text)))).toEqual(original)
  })
})

describe('fromYaml of toYaml of a draft with names of 1100 characters', () => {
  const long = 'a'.repeat(1100)

  it.each([
    {
      name: 'item_name',
      draft: validDraft({ input: [{ location: 'body', items: [item(long)] }] })
    },
    {
      name: 'property_name',
      draft: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc', {
                schema: schema({ type: 'object', properties: [{ name: long, schema: schema({ type: 'string' }) }], required: [long] })
              })
            ]
          }
        ]
      })
    },
    {
      name: 'when_item',
      draft: validDraft({ rules: [rule({ when: [{ item: long, value: 'x', kind: 'string' }], forbid: ['def'] })] })
    }
  ])('returns the same draft: $name', ({ draft }) => {
    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a draft with titles', () => {
  it.each([
    { name: 'plain_text', title: 'あああ' },
    { name: 'digits', title: '123' },
    { name: 'yaml_boolean_word', title: 'true' },
    { name: 'colon_and_hash', title: 'abc: def # ghi' },
    { name: 'leading_and_trailing_space', title: ' abc ' },
    { name: 'line_feed', title: 'abc\ndef' }
  ])('returns the same draft: $name', ({ title }) => {
    const element = schema({ type: 'string', title })
    const body = schema({ type: 'object', title, properties: [{ name: 'abc', schema: schema({ type: 'array', title, items: element }) }] })
    const draft = validDraft({
      input: [{ location: 'body', items: [item('xyz', { schema: body })] }],
      output: { accepted: response('200', { type: 'integer', title }), rejected: response('400', { type: 'boolean', title }) }
    })
    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a spec file with the keys for documents, values and other properties', () => {
  it('gives the spec apitool reads from the file', () => {
    const text = fixture('schema.keywords')

    expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
  })
})

describe('fromYaml of toYaml of a draft with the keys for documents, values and other properties', () => {
  it.each([
    { name: 'empty_string', type: 'string' as const, value: '' },
    { name: 'string_that_reads_as_a_boolean', type: 'string' as const, value: 'true' },
    { name: 'string_with_a_line_feed', type: 'string' as const, value: 'abc\ndef' },
    { name: 'number_with_a_trailing_zero', type: 'number' as const, value: '1.0' },
    { name: 'integer', type: 'integer' as const, value: '-5' },
    { name: 'boolean', type: 'boolean' as const, value: 'false' },
    { name: 'object', type: 'object' as const, value: '{"a":1.0,"b":[null,"c: d"]}' },
    { name: 'json_string_for_any_type', type: 'any' as const, value: '"abc"' },
    { name: 'null_for_any_type', type: 'any' as const, value: 'null' },
    { name: 'list_with_spaces_for_any_type', type: 'any' as const, value: '[1, {"a": "# b"}]' }
  ])('returns the same default and example: $name', ({ type, value }) => {
    const draft = validDraft({
      input: [{ location: 'body', items: [item('abc', { schema: schema({ type, default: value, example: value }) })] }]
    })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it.each([
    {
      name: 'every_key_of_a_string',
      fields: {
        type: 'string' as const,
        description: 'abc: def\nghi',
        format: 'email',
        minLength: '1',
        nullable: true,
        deprecated: true,
        readOnly: false,
        writeOnly: true
      }
    },
    { name: 'members_and_format_of_a_number', fields: { type: 'number' as const, enum: ['1', '2.50', '1e3'], format: 'double', nullable: false } },
    {
      name: 'distinct_elements',
      fields: { type: 'array' as const, items: schema({ type: 'integer', description: 'あああ' }), uniqueItems: true, default: '[1,2]' }
    },
    { name: 'closed_object', fields: { type: 'object' as const, additionalProperties: false } },
    { name: 'open_object', fields: { type: 'object' as const, additionalProperties: true } },
    {
      name: 'map',
      fields: {
        type: 'object' as const,
        properties: [{ name: 'abc', schema: schema({ type: 'any', description: 'あああ' }) }],
        required: ['abc'],
        additionalProperties: schema({ type: 'string', minLength: '1', nullable: true })
      }
    },
    { name: 'map_of_a_schema_without_a_type', fields: { type: 'object' as const, additionalProperties: schema({}) } }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft({
      input: [{ location: 'body', items: [item('abc', { schema: schema(fields) })] }],
      output: { accepted: response('200', fields), rejected: response('400') }
    })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })

  it.each([
    { name: 'description', fields: { description: 'abc\ndef' } },
    { name: 'deprecated_true', fields: { deprecated: true } },
    { name: 'deprecated_false', fields: { deprecated: false } }
  ])('returns the same item: $name', ({ fields }) => {
    const draft = validDraft({ input: [{ location: 'header', items: [item('abc', fields)] }] })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a draft with responses beside accepted and rejected', () => {
  it('gives the spec apitool reads from the file with other responses', () => {
    const text = fixture('responses.select')

    expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
  })

  it.each([
    { name: 'plain_name', names: ['not_found'] },
    { name: 'two_names', names: ['not_found', 'gone'] },
    { name: 'empty_name', names: [''] },
    { name: 'name_that_reads_as_a_number', names: ['404'] },
    { name: 'name_with_a_colon_and_a_space', names: ['abc: def'] }
  ])('returns the same draft: $name', ({ names }) => {
    const draft = validDraft({
      output: {
        accepted: response('200'),
        rejected: response('400'),
        others: names.map((name, index) => ({ name, ...response(String(404 + index), { type: 'object' }) }))
      }
    })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a draft with the keys of a response', () => {
  it.each(['responses.full', 'responses.typed'])('gives the spec apitool reads from the file: %s', (name) => {
    const text = fixture(name)

    expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
  })

  it.each([
    { name: 'no_body', fields: { schema: schema({}) } },
    { name: 'content_type', fields: { contentType: 'application/problem+json' } },
    { name: 'content_type_that_reads_as_a_number', fields: { contentType: '5' } },
    { name: 'status_default', fields: { status: 'default' } },
    {
      name: 'headers',
      fields: {
        headers: [
          { name: 'X-Count', required: true, schema: schema({ type: 'integer', minimum: '0' }) },
          { name: 'X-Trace', required: false, schema: schema({ type: 'string', enum: ['abc'] }) },
          { name: '', required: null, schema: schema({}) }
        ]
      }
    }
  ])('returns the same draft: $name', ({ fields }) => {
    const changed = { ...response('201'), ...fields }
    const draft = validDraft({
      rules: [rule({ when: [{ item: 'abc', value: 'def', kind: 'string' }], forbid: ['ghi'], response: changed })],
      output: { accepted: changed, rejected: response('400'), others: [{ name: 'other', ...changed }] }
    })

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a draft with the keys for the documents and security', () => {
  const scheme = (fields: object) => ({ ...emptyScheme(), ...fields })

  it.each(['responses.get', 'responses.delete'])('gives the spec apitool reads from the file: %s', (name) => {
    const text = fixture(name)

    expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
  })

  it.each([
    { name: 'summary_and_description', fields: { summary: 'aaa', description: 'bbb\nccc: ddd' } },
    { name: 'summary_that_reads_as_a_number', fields: { summary: '5' } },
    { name: 'tags', fields: { tags: ['aaa', '', 'true'] } },
    { name: 'deprecated_true', fields: { deprecated: true } },
    { name: 'deprecated_false', fields: { deprecated: false } },
    { name: 'response_description', fields: { output: { accepted: { ...response('200'), description: 'eee' }, rejected: response('400') } } },
    { name: 'new_scheme', fields: { security: [scheme({})] } },
    { name: 'api_key', fields: { security: [scheme({ id: 'k', type: 'apiKey', in: 'cookie', name: '5' })] } },
    { name: 'http', fields: { security: [scheme({ id: 'h', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })] } },
    { name: 'openid_connect', fields: { security: [scheme({ id: 'c', type: 'openIdConnect', openIdConnectUrl: 'https://a.example/c', scopes: ['read', ''] })] } },
    {
      name: 'oauth2',
      fields: {
        security: [
          scheme({
            id: 'o',
            type: 'oauth2',
            flows: [
              { name: 'implicit', authorizationUrl: '', tokenUrl: '', refreshUrl: '', scopes: [] },
              {
                name: 'authorizationCode',
                authorizationUrl: 'https://a.example/a',
                tokenUrl: 'https://a.example/t',
                refreshUrl: 'https://a.example/r',
                scopes: [
                  { name: 'read', description: 'aaa: bbb' },
                  { name: '', description: '' }
                ]
              }
            ],
            scopes: ['read']
          })
        ]
      }
    }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft(fields)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})

describe('fromYaml of toYaml of a draft with query styles and a form body', () => {
  it.each(['query.styles', 'form.body', 'property.names'])('gives the spec apitool reads from the file: %s', (name) => {
    const text = fixture(name)

    expect(parseSpec(toYaml(read(text)))).toEqual(parseSpec(text))
  })

  it.each([
    { name: 'style_form', fields: { input: [{ location: 'query' as const, items: [item('abc', { style: 'form' as const, schema: schema({ type: 'array', items: schema({ type: 'integer' }) }) })] }] } },
    { name: 'style_json', fields: { input: [{ location: 'query' as const, items: [item('abc', { style: 'json' as const })] }] } },
    { name: 'form_type', fields: { requestContentType: 'application/x-www-form-urlencoded' as const } },
    { name: 'json_type', fields: { requestContentType: 'application/json' as const } },
    {
      name: 'property_names_with_separators',
      fields: {
        input: [
          {
            location: 'body' as const,
            items: [item('abc', { schema: schema({ type: 'object', properties: [{ name: 'a.b', schema: schema({ type: 'string' }) }, { name: 'c:d[e]', schema: schema({ type: 'string' }) }] }) })]
          }
        ]
      }
    }
  ])('returns the same draft: $name', ({ fields }) => {
    const draft = validDraft(fields)

    expect(fromYaml(toYaml(draft))).toEqual({ ok: true, draft, comments: false })
  })
})
