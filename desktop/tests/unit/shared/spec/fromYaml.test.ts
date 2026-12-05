import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'
import { emptyDraft, emptyResponse, emptySchema, emptyScheme } from '../../../../src/shared/spec/draft'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { item, response, rule, schema, validDraft } from './helpers'

const BAD = 'The form cannot show this value.'
const unknown = (key: string): string => `The form has no field for the key "${key}".`
const duplicate = (key: string): string => `The key "${key}" is written twice.`
const yamlMessage = (text: string): string => `Could not read the file as YAML. ${parseDocument(text).errors[0]?.message}`

const lines = (...rows: string[]): string => `${rows.join('\n')}\n`
const HEAD = ['endpoint: abc', 'method: GET', 'path: /abc']
const OUTPUT = [
  'output:',
  '  accepted:',
  '    status: 200',
  '    schema: { type: string }',
  '  rejected:',
  '    status: 400',
  '    schema: { type: string }'
]
/** Three header lines, then the rows given, then a valid output. */
const doc = (...rows: string[]): string => lines(...HEAD, ...rows, ...OUTPUT)
/** The rows of an item `abc` under `body`, ending with the given schema rows (line 9 on). */
const bodyItem = (...schemaRows: string[]): string =>
  doc('input:', '  body:', '    abc:', '      required: true', '      schema:', ...schemaRows.map((row) => `        ${row}`))

describe('fromYaml', () => {
  it.each([
    {
      name: 'keyword_of_another_type',
      text: bodyItem('type: string', 'minimum: 1'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: unknown('minimum') }]
    },
    {
      name: 'required_name_without_property',
      text: bodyItem('type: object', 'properties:', '  ghi: { type: string }', 'required: [jkl]'),
      expected: [{ location: 'input.body.abc.schema.required[0]', line: 12, message: BAD }]
    },
    {
      name: 'required_name_twice',
      text: bodyItem('type: object', 'properties:', '  ghi: { type: string }', 'required: [ghi, ghi]'),
      expected: [{ location: 'input.body.abc.schema.required[1]', line: 12, message: BAD }]
    },
    {
      name: 'required_not_a_name',
      text: bodyItem('type: object', 'properties:', '  ghi: { type: string }', 'required: [5]'),
      expected: [{ location: 'input.body.abc.schema.required[0]', line: 12, message: BAD }]
    },
    {
      name: 'key_written_twice',
      text: bodyItem('type: string', 'minLength: 1', 'minLength: 2'),
      expected: [{ location: 'input.body.abc.schema.minLength', line: 11, message: duplicate('minLength') }]
    },
    {
      name: 'examples_key_inside_item_schema',
      text: bodyItem('type: string', 'examples: { valid: a, invalid: b }'),
      expected: [{ location: 'input.body.abc.schema.examples', line: 10, message: unknown('examples') }]
    },
    {
      name: 'empty_enum',
      text: bodyItem('type: string', 'enum: []'),
      expected: [{ location: 'input.body.abc.schema.enum', line: 10, message: BAD }]
    },
    {
      name: 'enum_member_not_a_string',
      text: bodyItem('type: string', 'enum: [a, 5]'),
      expected: [{ location: 'input.body.abc.schema.enum[1]', line: 10, message: BAD }]
    },
    {
      name: 'unknown_type',
      text: bodyItem('type: foo'),
      expected: [{ location: 'input.body.abc.schema.type', line: 9, message: BAD }]
    },
    {
      name: 'boolean_for_numeric_field',
      text: bodyItem('type: integer', 'minimum: true'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: BAD }]
    },
    {
      name: 'numeric_text_in_a_string',
      text: bodyItem('type: integer', 'minimum: "5"'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: BAD }]
    },
    {
      name: 'null_for_numeric_field',
      text: bodyItem('type: integer', 'minimum:'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: BAD }]
    },
    {
      name: 'unknown_location',
      text: doc('input:', '  cookie: {}'),
      expected: [{ location: 'input.cookie', line: 5, message: unknown('cookie') }]
    },
    {
      name: 'item_not_a_map',
      text: doc('input:', '  body:', '    abc: 5'),
      expected: [{ location: 'input.body.abc', line: 6, message: BAD }]
    },
    {
      name: 'item_required_not_a_boolean',
      text: doc('input:', '  body:', '    abc:', '      required: "yes"'),
      expected: [{ location: 'input.body.abc.required', line: 7, message: BAD }]
    },
    {
      name: 'examples_key_outside_the_format',
      text: doc('input:', '  body:', '    abc:', '      examples: { valid: a, other: b }'),
      expected: [{ location: 'input.body.abc.examples.other', line: 7, message: unknown('other') }]
    },
    {
      name: 'merge_key_at_the_root',
      text: lines(...HEAD, '<<: 1', ...OUTPUT),
      expected: [{ location: '<<', line: 4, message: unknown('<<') }]
    },
    {
      name: 'merge_key_inside_an_item',
      text: doc('input:', '  body:', '    abc:', '      <<: 1'),
      expected: [{ location: 'input.body.abc.<<', line: 7, message: unknown('<<') }]
    },
    {
      name: 'examples_without_invalid',
      text: doc('input:', '  body:', '    abc:', '      examples: { valid: a }'),
      expected: [{ location: 'input.body.abc.examples', line: 7, message: BAD }]
    },
    {
      name: 'examples_without_valid',
      text: doc('input:', '  body:', '    abc:', '      examples: { invalid: b }'),
      expected: [{ location: 'input.body.abc.examples', line: 7, message: BAD }]
    },
    {
      name: 'nested_examples_without_invalid',
      text: bodyItem('type: object', 'properties:', '  ghi: { type: string, examples: { valid: a } }'),
      expected: [{ location: 'input.body.abc.schema.properties.ghi.examples', line: 11, message: BAD }]
    },
    {
      name: 'root_key_outside_the_format',
      text: lines(...HEAD, 'foo: 1', ...OUTPUT),
      expected: [{ location: 'foo', line: 4, message: unknown('foo') }]
    },
    {
      name: 'root_key_written_twice',
      text: lines('endpoint: abc', 'endpoint: def', ...OUTPUT),
      expected: [{ location: 'endpoint', line: 2, message: duplicate('endpoint') }]
    },
    {
      name: 'root_not_a_map',
      text: lines('- a'),
      expected: [{ location: '', line: 1, message: BAD }]
    },
    {
      name: 'empty_text',
      text: '',
      expected: [{ location: '', message: BAD }]
    },
    {
      name: 'string_field_holds_a_number',
      text: lines('endpoint: 5', 'method: GET', 'path: /abc', ...OUTPUT),
      expected: [{ location: 'endpoint', line: 1, message: BAD }]
    },
    {
      name: 'unknown_method',
      text: lines('endpoint: abc', 'method: FOO', 'path: /abc', ...OUTPUT),
      expected: [{ location: 'method', line: 2, message: BAD }]
    },
    {
      name: 'combination_outside_the_select',
      text: doc('combination: 4'),
      expected: [{ location: 'combination', line: 4, message: BAD }]
    },
    {
      name: 'combination_as_a_string',
      text: doc('combination: "2"'),
      expected: [{ location: 'combination', line: 4, message: BAD }]
    },
    {
      name: 'language_outside_the_select',
      text: doc('language: ruby'),
      expected: [{ location: 'language', line: 4, message: BAD }]
    },
    {
      name: 'language_as_a_number',
      text: doc('language: 1'),
      expected: [{ location: 'language', line: 4, message: BAD }]
    },
    {
      name: 'language_empty',
      text: doc('language: ""'),
      expected: [{ location: 'language', line: 4, message: BAD }]
    },
    {
      name: 'platform_outside_the_select',
      text: doc('platform: gcp'),
      expected: [{ location: 'platform', line: 4, message: BAD }]
    },
    {
      name: 'platform_in_capitals',
      text: doc('platform: AWS-Lambda'),
      expected: [{ location: 'platform', line: 4, message: BAD }]
    },
    {
      name: 'rules_not_a_list',
      text: doc('rules: 5'),
      expected: [{ location: 'rules', line: 4, message: BAD }]
    },
    {
      name: 'when_value_null',
      text: doc('rules:', '  - id: abc', '    when: { a: ~ }', '    forbid: [b]'),
      expected: [{ location: 'rules[0].when.a', line: 6, message: BAD }]
    },
    {
      name: 'when_value_infinite',
      text: doc('rules:', '  - id: abc', '    when: { a: .inf }', '    forbid: [b]'),
      expected: [{ location: 'rules[0].when.a', line: 6, message: BAD }]
    },
    {
      name: 'infinity_for_numeric_field',
      text: bodyItem('type: number', 'minimum: .inf'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: BAD }]
    },
    {
      name: 'negative_infinity_for_numeric_field',
      text: bodyItem('type: number', 'minimum: -.inf'),
      expected: [{ location: 'input.body.abc.schema.minimum', line: 10, message: BAD }]
    },
    {
      name: 'nan_for_numeric_field',
      text: bodyItem('type: number', 'maximum: .nan'),
      expected: [{ location: 'input.body.abc.schema.maximum', line: 10, message: BAD }]
    },
    {
      name: 'empty_string_for_numeric_field',
      text: bodyItem('type: string', 'minLength: ""'),
      expected: [{ location: 'input.body.abc.schema.minLength', line: 10, message: BAD }]
    },
    {
      name: 'require_member_not_a_string',
      text: doc('rules:', '  - id: abc', '    require: [5]'),
      expected: [{ location: 'rules[0].require[0]', line: 6, message: BAD }]
    },
    {
      name: 'rule_key_outside_the_format',
      text: doc('rules:', '  - id: abc', '    bar: 1'),
      expected: [{ location: 'rules[0].bar', line: 6, message: unknown('bar') }]
    },
    {
      name: 'output_not_a_map',
      text: lines(...HEAD, 'output: 5'),
      expected: [{ location: 'output', line: 4, message: BAD }]
    },
    {
      name: 'status_boolean',
      text: lines(...HEAD, 'output:', '  accepted:', '    status: true'),
      expected: [{ location: 'output.accepted.status', line: 6, message: BAD }]
    },
    {
      name: 'two_places',
      text: lines('endpoint: abc', 'method: FOO', 'path: /abc', 'foo: 1', ...OUTPUT),
      expected: [
        { location: 'method', line: 2, message: BAD },
        { location: 'foo', line: 4, message: unknown('foo') }
      ]
    }
  ])('returns the problems of each place: $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: false, problems: expected })
  })

  it.each([
    { name: 'unclosed_flow_list', text: 'endpoint: [\n' },
    { name: 'tab_indent', text: 'endpoint: abc\ninput:\n\tbody: {}\n' },
    { name: 'second_document', text: `${doc()}---\n${doc()}` }
  ])('returns a problem with the YAML library message: $name', ({ text }) => {
    const result = fromYaml(text)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.problems[0]?.message).toBe(yamlMessage(text))
      expect(result.problems[0]?.location).toBe('')
    }
  })

  it.each([
    { name: 'valid_minimal_spec', text: doc(), expected: validDraft() },
    { name: 'language_set', text: doc('language: java'), expected: validDraft({ language: 'java' }) },
    { name: 'platform_set', text: doc('platform: azure-functions'), expected: validDraft({ platform: 'azure-functions' }) },
    {
      name: 'language_and_platform_after_combination',
      text: doc('combination: 3', 'language: typescript', 'platform: aws-lambda'),
      expected: validDraft({ combination: '3', language: 'typescript', platform: 'aws-lambda' })
    },
    {
      name: 'missing_keys_give_empty_values',
      text: 'endpoint: abc\n',
      expected: { ...emptyDraft(), endpoint: 'abc' }
    },
    {
      name: 'array_without_items',
      text: bodyItem('type: array'),
      expected: validDraft({
        input: [{ location: 'body', items: [item('abc', { schema: schema({ type: 'array', items: emptySchema() }) })] }]
      })
    },
    {
      name: 'anchor_and_alias',
      text: lines(
        ...HEAD,
        'output:',
        '  accepted: &r',
        '    status: 200',
        '    schema: { type: string }',
        '  rejected: *r'
      ),
      expected: validDraft({ output: { accepted: response('200'), rejected: response('200') } })
    },
    {
      name: 'two_items_of_one_name',
      text: doc(
        'input:',
        '  body:',
        '    abc: { required: true, schema: { type: string } }',
        '    abc: { required: false, schema: { type: boolean } }'
      ),
      expected: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc'),
              item('abc', { required: false, schema: schema({ type: 'boolean' }) })
            ]
          }
        ]
      })
    },
    {
      name: 'two_when_rows_of_one_item',
      text: doc('rules:', '  - id: abc', '    when: { a: x, a: 5 }', '    forbid: [b]'),
      expected: validDraft({
        rules: [
          rule({
            when: [
              { item: 'a', value: 'x', kind: 'string' },
              { item: 'a', value: '5', kind: 'number' }
            ],
            forbid: ['b']
          })
        ]
      })
    },
    {
      name: 'when_boolean_and_item_without_required',
      text: doc(
        'input:',
        '  body:',
        '    abc: { schema: { type: boolean } }',
        'rules:',
        '  - id: abc',
        '    when: { abc: true }',
        '    forbid: [def]'
      ),
      expected: validDraft({
        input: [{ location: 'body', items: [item('abc', { required: null, schema: schema({ type: 'boolean' }) })] }],
        rules: [rule({ when: [{ item: 'abc', value: 'true', kind: 'boolean' }], forbid: ['def'] })]
      })
    },
    {
      name: 'rule_response',
      text: doc(
        'rules:',
        '  - id: abc',
        '    when: { a: x }',
        '    require: [b]',
        '    response: { status: 409, schema: { type: boolean } }'
      ),
      expected: validDraft({
        rules: [
          rule({
            when: [{ item: 'a', value: 'x', kind: 'string' }],
            require: ['b'],
            response: response('409', { type: 'boolean' })
          })
        ]
      })
    },
    {
      name: 'nested_examples_inside_a_property',
      text: bodyItem(
        'type: object',
        'properties:',
        '  ghi: { type: string, pattern: "^a$", examples: { valid: a, invalid: b } }'
      ),
      expected: validDraft({
        input: [
          {
            location: 'body',
            items: [
              item('abc', {
                schema: schema({
                  type: 'object',
                  properties: [
                    {
                      name: 'ghi',
                      schema: schema({ type: 'string', pattern: '^a$', examples: { valid: 'a', invalid: 'b' } })
                    }
                  ]
                })
              })
            ]
          }
        ]
      })
    },
    {
      name: 'response_without_status',
      text: lines(...HEAD, 'output:', '  accepted:', '    schema: { type: string }', '  rejected:', '    status: 400', '    schema: { type: string }'),
      expected: validDraft({ output: { accepted: response(''), rejected: response('400') } })
    },
    {
      name: 'response_without_schema',
      text: lines(...HEAD, 'output:', '  accepted:', '    status: 200', '  rejected:', '    status: 400', '    schema: { type: string }'),
      expected: validDraft({ output: { accepted: { status: '200', schema: emptySchema() }, rejected: response('400') } })
    },
    {
      name: 'accepted_missing_beside_rejected',
      text: lines(...HEAD, 'output:', '  rejected:', '    status: 400', '    schema: { type: string }'),
      expected: validDraft({ output: { accepted: emptyResponse(), rejected: response('400') } })
    },
    {
      name: 'rule_without_when',
      text: doc('rules:', '  - id: abc', '    forbid: [b]'),
      expected: validDraft({ rules: [rule({ forbid: ['b'] })] })
    },
    {
      name: 'tagged_string_scalar',
      text: lines('endpoint: !!str 5', 'method: GET', 'path: /abc', ...OUTPUT),
      expected: validDraft({ endpoint: '5' })
    },
    {
      name: 'merge_key_as_item_name',
      text: doc('input:', '  body:', '    <<: { required: true, schema: { type: string } }'),
      expected: validDraft({ input: [{ location: 'body', items: [item('<<')] }] })
    },
    {
      name: 'merge_key_as_property_name',
      text: bodyItem('type: object', 'properties:', '  <<: { type: string }'),
      expected: validDraft({
        input: [
          {
            location: 'body',
            items: [item('abc', { schema: schema({ type: 'object', properties: [{ name: '<<', schema: schema({ type: 'string' }) }] }) })]
          }
        ]
      })
    },
    {
      name: 'merge_key_as_when_item',
      text: doc('rules:', '  - id: abc', '    when: { <<: x }', '    forbid: [b]'),
      expected: validDraft({ rules: [rule({ when: [{ item: '<<', value: 'x', kind: 'string' }], forbid: ['b'] })] })
    },
    {
      name: 'hexadecimal_when_value_is_a_number',
      text: doc('rules:', '  - id: abc', '    when: { a: 0x10 }', '    forbid: [b]'),
      expected: validDraft({ rules: [rule({ when: [{ item: 'a', value: '16', kind: 'number' }], forbid: ['b'] })] })
    },
    {
      name: 'empty_output',
      text: lines(...HEAD, 'output: {}'),
      expected: validDraft({ output: { accepted: emptyResponse(), rejected: emptyResponse() } })
    }
  ])('returns the draft of the file: $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: true, draft: expected, comments: false })
  })

  it.each([
    { name: 'plain_integer', yaml: '18', expected: '18' },
    { name: 'decimal_with_trailing_zero', yaml: '0.10', expected: '0.10' },
    { name: 'exponent', yaml: '1e3', expected: '1e3' },
    { name: 'leading_plus', yaml: '+5', expected: '+5' },
    { name: 'beyond_safe_integer', yaml: '9007199254740993', expected: '9007199254740993' },
    { name: 'letters_in_a_string', yaml: 'abc', expected: 'abc' },
    { name: 'quoted_comma', yaml: '"1,5"', expected: '1,5' },
    { name: 'hexadecimal_number', yaml: '0x10', expected: '16' },
    { name: 'octal_number', yaml: '0o17', expected: '15' }
  ])('returns the decimal text of a numeric field: $name', ({ yaml, expected }) => {
    const result = fromYaml(bodyItem('type: number', `minimum: ${yaml}`))

    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.draft.input[0]?.items[0]?.schema.minimum).toBe(expected)
  })

  it.each([
    { name: 'comment_line', text: `# abc\n${doc()}`, expected: true },
    { name: 'trailing_comment', text: doc().replace('path: /abc', 'path: /abc # def'), expected: true },
    { name: 'hash_in_quoted_string', text: doc().replace('path: /abc', 'path: "/a #b"'), expected: false },
    { name: 'hash_in_block_scalar', text: doc().replace('path: /abc', 'path: |-\n  /a\n  # b'), expected: false },
    { name: 'no_comment', text: doc(), expected: false }
  ])('returns comments for $name', ({ text, expected }) => {
    expect(fromYaml(text)).toMatchObject({ ok: true, comments: expected })
  })

  it('returns a problem for a file of nested aliases within one second', () => {
    const levels = ['    i0:', '      schema: &s0 { type: string }']
    for (let n = 1; n <= 16; n++) {
      levels.push(`    i${n}:`, `      schema: &s${n} { type: object, properties: { a: *s${n - 1}, b: *s${n - 1} } }`)
    }
    const started = Date.now()
    const result = fromYaml(doc('input:', '  body:', ...levels))

    expect(Date.now() - started).toBeLessThan(1000)
    expect(result).toEqual({
      ok: false,
      problems: [{ location: '', message: 'Could not read the file as YAML. The file resolves more than 100 aliases.' }]
    })
  })
})

describe('fromYaml of a title', () => {
  const body = (fields: Parameters<typeof schema>[0]) =>
    validDraft({ input: [{ location: 'body', items: [item('abc', { schema: schema(fields) })] }] })

  it.each([
    { name: 'integer', text: bodyItem('type: integer', 'title: あああ'), expected: body({ type: 'integer', title: 'あああ' }) },
    { name: 'boolean', text: bodyItem('type: boolean', 'title: あああ'), expected: body({ type: 'boolean', title: 'あああ' }) },
    {
      name: 'array_and_its_element',
      text: bodyItem('type: array', 'title: あああ', 'items: { type: string, title: いいい }'),
      expected: body({ type: 'array', title: 'あああ', items: schema({ type: 'string', title: 'いいい' }) })
    },
    {
      name: 'property',
      text: bodyItem('type: object', 'properties:', '  ghi: { type: number, title: あああ }'),
      expected: body({ type: 'object', properties: [{ name: 'ghi', schema: schema({ type: 'number', title: 'あああ' }) }] })
    },
    { name: 'quoted_number', text: bodyItem('type: string', 'title: "123"'), expected: body({ type: 'string', title: '123' }) }
  ])('returns the draft with the title for $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: true, draft: expected, comments: false })
  })

  it.each([
    {
      name: 'empty_title',
      text: bodyItem('type: string', 'title: ""'),
      expected: [{ location: 'input.body.abc.schema.title', line: 10, message: BAD }]
    },
    {
      name: 'number_as_title',
      text: bodyItem('type: string', 'title: 5'),
      expected: [{ location: 'input.body.abc.schema.title', line: 10, message: BAD }]
    },
    {
      name: 'title_without_type',
      text: bodyItem('title: あああ'),
      expected: [{ location: 'input.body.abc.schema.title', line: 9, message: unknown('title') }]
    }
  ])('returns a problem at the title for $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: false, problems: expected })
  })
})

describe('fromYaml of the keys for documents, values and other properties', () => {
  const body = (fields: Parameters<typeof schema>[0]) =>
    validDraft({ input: [{ location: 'body', items: [item('abc', { schema: schema(fields) })] }] })

  it.each([
    {
      name: 'the_keys_of_every_type',
      text: bodyItem(
        'type: string',
        'description: あああ',
        'format: email',
        'nullable: true',
        'default: abc',
        'example: "5"',
        'deprecated: false',
        'readOnly: true',
        'writeOnly: false'
      ),
      expected: body({
        type: 'string',
        description: 'あああ',
        format: 'email',
        nullable: true,
        default: 'abc',
        example: '5',
        deprecated: false,
        readOnly: true,
        writeOnly: false
      })
    },
    {
      name: 'a_number_with_members_and_a_format',
      text: bodyItem('type: number', 'enum: [1, 2.50]', 'format: double', 'default: 2.50'),
      expected: body({ type: 'number', enum: ['1', '2.50'], format: 'double', default: '2.50' })
    },
    {
      name: 'a_list_value_outside_json',
      text: bodyItem('type: array', 'items: { type: string }', 'uniqueItems: true', 'default: [a, b]'),
      expected: body({ type: 'array', items: schema({ type: 'string' }), uniqueItems: true, default: '["a","b"]' })
    },
    {
      name: 'a_list_value_of_one_json_line',
      text: bodyItem('type: array', 'items: { type: integer }', 'example: [1, 2]'),
      expected: body({ type: 'array', items: schema({ type: 'integer' }), example: '[1, 2]' })
    },
    {
      name: 'a_closed_object',
      text: bodyItem('type: object', 'additionalProperties: false'),
      expected: body({ type: 'object', additionalProperties: false })
    },
    {
      name: 'a_map_with_a_value_of_several_lines',
      text: bodyItem('type: object', 'additionalProperties: { type: integer, minimum: 0 }', 'default:', '  a: 1'),
      expected: body({ type: 'object', additionalProperties: schema({ type: 'integer', minimum: '0' }), default: '{"a":1}' })
    },
    {
      name: 'a_plain_text_for_any_type',
      text: bodyItem('type: any', 'example: abc', 'default: null'),
      expected: body({ type: 'any', example: '"abc"', default: 'null' })
    },
    {
      name: 'a_boolean_value',
      text: bodyItem('type: boolean', 'default: false'),
      expected: body({ type: 'boolean', default: 'false' })
    },
    {
      name: 'the_keys_of_an_item',
      text: doc('input:', '  query:', '    abc:', '      description: あああ', '      deprecated: false', '      schema: { type: string }'),
      expected: validDraft({
        input: [{ location: 'query', items: [item('abc', { required: null, description: 'あああ', deprecated: false })] }]
      })
    }
  ])('returns the draft for $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: true, draft: expected, comments: false })
  })

  it.each([
    { name: 'an_empty_description', rows: ['type: string', 'description: ""'], key: 'description', message: BAD },
    { name: 'an_empty_format', rows: ['type: integer', 'format: ""'], key: 'format', message: BAD },
    { name: 'a_mark_outside_true_and_false', rows: ['type: string', 'nullable: "yes"'], key: 'nullable', message: BAD },
    { name: 'nullable_for_any_type', rows: ['type: any', 'nullable: true'], key: 'nullable', message: unknown('nullable') },
    { name: 'uniqueItems_outside_an_array', rows: ['type: string', 'uniqueItems: true'], key: 'uniqueItems', message: unknown('uniqueItems') },
    { name: 'a_format_for_a_boolean', rows: ['type: boolean', 'format: abc'], key: 'format', message: unknown('format') },
    { name: 'a_quoted_number_as_a_member', rows: ['type: integer', 'enum: [1, "2"]'], key: 'enum[1]', message: BAD },
    { name: 'a_number_as_the_value_of_a_string', rows: ['type: string', 'default: 5'], key: 'default', message: BAD },
    { name: 'a_value_outside_json', rows: ['type: any', 'example: .nan'], key: 'example', message: BAD },
    { name: 'a_text_for_other_properties', rows: ['type: object', 'additionalProperties: abc'], key: 'additionalProperties', message: BAD }
  ])('returns a problem for $name', ({ rows, key, message }) => {
    expect(fromYaml(bodyItem(...rows))).toEqual({
      ok: false,
      problems: [{ location: `input.body.abc.schema.${key}`, line: 10, message }]
    })
  })

  it.each([
    { name: 'an_empty_description', row: 'description: ""', key: 'description' },
    { name: 'a_mark_outside_true_and_false', row: 'deprecated: 1', key: 'deprecated' }
  ])('returns a problem at the item for $name', ({ row, key }) => {
    expect(fromYaml(doc('input:', '  body:', '    abc:', `      ${row}`))).toEqual({
      ok: false,
      problems: [{ location: `input.body.abc.${key}`, line: 7, message: BAD }]
    })
  })
})

describe('fromYaml of the responses beside accepted and rejected', () => {
  const output = (...rows: string[]): string =>
    lines(...HEAD, 'output:', '  accepted: { status: 200, schema: { type: string } }', '  rejected: { status: 400, schema: { type: string } }', ...rows)

  it.each([
    {
      name: 'the_other_responses_in_file_order',
      text: output('  not_found: { status: 404, schema: { type: boolean } }', '  Gone 2: { status: 410, schema: { type: integer } }'),
      expected: [
        { name: 'not_found', ...response('404', { type: 'boolean' }) },
        { name: 'Gone 2', ...response('410', { type: 'integer' }) }
      ]
    },
    {
      name: 'two_responses_under_one_name',
      text: output('  abc: { status: 404, schema: { type: boolean } }', '  abc: { status: 410, schema: { type: integer } }'),
      expected: [
        { name: 'abc', ...response('404', { type: 'boolean' }) },
        { name: 'abc', ...response('410', { type: 'integer' }) }
      ]
    }
  ])('returns $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: true, draft: validDraft({ output: { accepted: response('200'), rejected: response('400'), others: expected } }), comments: false })
  })

  it('returns no list of other responses for accepted and rejected alone', () => {
    const result = fromYaml(output())

    expect(result.ok && 'others' in result.draft.output).toBe(false)
  })

  it.each([
    { name: 'accepted', row: '  accepted: { status: 201, schema: { type: string } }' },
    { name: 'rejected', row: '  rejected: { status: 422, schema: { type: string } }' }
  ])('returns a problem for $name written twice', ({ name, row }) => {
    expect(fromYaml(output(row))).toEqual({
      ok: false,
      problems: [{ location: `output.${name}`, line: 7, message: duplicate(name) }]
    })
  })
})

describe('fromYaml of the keys of a response', () => {
  const accepted = (...rows: string[]): string =>
    lines(...HEAD, 'output:', '  accepted:', ...rows.map((row) => `    ${row}`), '  rejected:', '    status: 400', '    schema: { type: string }')
  const draft = (fields: object) => validDraft({ output: { accepted: { ...response('200'), ...fields }, rejected: response('400') } })

  it.each([
    {
      name: 'a_content_type_and_headers',
      text: accepted(
        'status: 200',
        'contentType: application/problem+json',
        'headers:',
        '  X-Count: { required: true, schema: { type: integer, minimum: 0 } }',
        '  X-Trace: { schema: { type: string } }',
        'schema: { type: string }'
      ),
      expected: draft({
        contentType: 'application/problem+json',
        headers: [
          { name: 'X-Count', required: true, schema: schema({ type: 'integer', minimum: '0' }) },
          { name: 'X-Trace', required: null, schema: schema({ type: 'string' }) }
        ]
      })
    },
    { name: 'the_status_default', text: accepted('status: default', 'schema: { type: string }'), expected: draft({ status: 'default' }) },
    { name: 'no_schema', text: accepted('status: 200'), expected: draft({ schema: emptySchema() }) }
  ])('returns the draft for $name', ({ text, expected }) => {
    expect(fromYaml(text)).toEqual({ ok: true, draft: expected, comments: false })
  })

  it.each([
    { name: 'a_schema_without_a_type', rows: ['status: 200', 'schema: {}'], location: 'output.accepted.schema', line: 7, message: BAD },
    { name: 'an_empty_content_type', rows: ['status: 200', 'contentType: ""', 'schema: { type: string }'], location: 'output.accepted.contentType', line: 7, message: BAD },
    { name: 'an_empty_map_of_headers', rows: ['status: 200', 'headers: {}'], location: 'output.accepted.headers', line: 7, message: BAD },
    {
      name: 'a_key_outside_the_format_in_a_header',
      rows: ['status: 200', 'headers:', '  X-Count: { required: true, other: 1 }'],
      location: 'output.accepted.headers.X-Count.other',
      line: 8,
      message: unknown('other')
    },
    {
      name: 'a_mark_outside_true_and_false_in_a_header',
      rows: ['status: 200', 'headers:', '  X-Count: { required: 1, schema: { type: integer } }'],
      location: 'output.accepted.headers.X-Count.required',
      line: 8,
      message: BAD
    }
  ])('returns a problem for $name', ({ rows, location, line, message }) => {
    expect(fromYaml(accepted(...rows))).toEqual({ ok: false, problems: [{ location, line, message }] })
  })
})

describe('fromYaml of the keys of the endpoint for the documents', () => {
  const accepted = (...rows: string[]): string =>
    lines(...HEAD, 'output:', '  accepted:', ...rows.map((row) => `    ${row}`), '  rejected:', '    status: 400', '    schema: { type: string }')

  it.each([
    { name: 'a_summary_and_a_description', rows: ['summary: aaa', 'description: bbb'], expected: validDraft({ summary: 'aaa', description: 'bbb' }) },
    { name: 'tags', rows: ['tags: [aaa, bbb]'], expected: validDraft({ tags: ['aaa', 'bbb'] }) },
    { name: 'the_mark_deprecated', rows: ['deprecated: true'], expected: validDraft({ deprecated: true }) },
    { name: 'the_mark_deprecated_as_false', rows: ['deprecated: false'], expected: validDraft({ deprecated: false }) }
  ])('returns the draft for $name', ({ rows, expected }) => {
    expect(fromYaml(doc(...rows))).toEqual({ ok: true, draft: expected, comments: false })
  })

  it('returns the draft for the description of a response', () => {
    const expected = validDraft({ output: { accepted: { ...response('200'), description: 'ccc' }, rejected: response('400') } })

    expect(fromYaml(accepted('status: 200', 'description: ccc', 'schema: { type: string }'))).toEqual({ ok: true, draft: expected, comments: false })
  })

  it.each([
    { name: 'an_empty_summary', rows: ['summary: ""'], location: 'summary' },
    { name: 'a_number_as_the_summary', rows: ['summary: 5'], location: 'summary' },
    { name: 'an_empty_description', rows: ['description: ""'], location: 'description' },
    { name: 'an_empty_list_of_tags', rows: ['tags: []'], location: 'tags' },
    { name: 'a_text_as_the_tags', rows: ['tags: aaa'], location: 'tags' },
    { name: 'a_number_as_a_tag', rows: ['tags: [aaa, 5]'], location: 'tags[1]' },
    { name: 'a_number_as_the_only_tag', rows: ['tags: [5]'], location: 'tags[0]' },
    { name: 'a_mark_outside_true_and_false', rows: ['deprecated: 1'], location: 'deprecated' }
  ])('returns a problem for $name', ({ rows, location }) => {
    expect(fromYaml(doc(...rows))).toEqual({ ok: false, problems: [{ location, line: 4, message: BAD }] })
  })

  it('returns a problem for an empty description of a response', () => {
    expect(fromYaml(accepted('status: 200', 'description: ""', 'schema: { type: string }'))).toEqual({
      ok: false,
      problems: [{ location: 'output.accepted.description', line: 7, message: BAD }]
    })
  })
})

describe('fromYaml of security', () => {
  const scheme = (fields: object) => ({ ...emptyScheme(), ...fields })
  const secured = (...rows: string[]): string => doc('security:', ...rows)

  it.each([
    { name: 'an_api_key', rows: ['  - { id: k, type: apiKey, in: header, name: X-Key }'], expected: [scheme({ id: 'k', type: 'apiKey', in: 'header', name: 'X-Key' })] },
    {
      name: 'an_http_scheme',
      rows: ['  - { id: h, type: http, scheme: bearer, bearerFormat: JWT }'],
      expected: [scheme({ id: 'h', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })]
    },
    {
      name: 'an_openid_connect_scheme',
      rows: ['  - { id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [read] }'],
      expected: [scheme({ id: 'c', type: 'openIdConnect', openIdConnectUrl: 'https://a.example/c', scopes: ['read'] })]
    },
    {
      name: 'an_oauth2_scheme_with_two_flows',
      rows: [
        '  - id: o',
        '    type: oauth2',
        '    flows:',
        '      password:',
        '        tokenUrl: "https://a.example/t"',
        '        scopes: {}',
        '      authorizationCode:',
        '        authorizationUrl: "https://a.example/a"',
        '        tokenUrl: "https://a.example/t"',
        '        refreshUrl: "https://a.example/r"',
        '        scopes: { read: aaa, write: "" }',
        '    scopes: [read]'
      ],
      expected: [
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
    },
    { name: 'a_scheme_without_a_type', rows: ['  - { id: k }'], expected: [scheme({ id: 'k' })] },
    {
      name: 'two_schemes_in_the_order_of_the_file',
      rows: ['  - { id: h, type: http, scheme: basic }', '  - { id: k, type: apiKey, in: query, name: key }'],
      expected: [scheme({ id: 'h', type: 'http', scheme: 'basic' }), scheme({ id: 'k', type: 'apiKey', in: 'query', name: 'key' })]
    }
  ])('returns the schemes for $name', ({ rows, expected }) => {
    expect(fromYaml(secured(...rows))).toEqual({ ok: true, draft: validDraft({ security: expected }), comments: false })
  })

  it.each([
    { name: 'a_type_outside_the_list', row: '  - { id: k, type: mutualTLS }', location: 'security[0].type', message: BAD },
    { name: 'a_place_outside_the_list', row: '  - { id: k, type: apiKey, in: body, name: key }', location: 'security[0].in', message: BAD },
    { name: 'an_http_scheme_outside_the_list', row: '  - { id: h, type: http, scheme: digest }', location: 'security[0].scheme', message: BAD },
    { name: 'an_empty_name', row: '  - { id: k, type: apiKey, in: header, name: "" }', location: 'security[0].name', message: BAD },
    { name: 'a_key_outside_the_format', row: '  - { id: k, type: apiKey, other: 1 }', location: 'security[0].other', message: unknown('other') },
    { name: 'a_flow_outside_the_list', row: '  - { id: o, type: oauth2, flows: { device: { scopes: {} } } }', location: 'security[0].flows.device', message: unknown('device') },
    { name: 'an_empty_map_of_flows', row: '  - { id: o, type: oauth2, flows: {} }', location: 'security[0].flows', message: BAD },
    { name: 'a_flow_without_scopes', row: '  - { id: o, type: oauth2, flows: { password: { tokenUrl: "https://a.example/t" } } }', location: 'security[0].flows.password', message: BAD },
    {
      name: 'a_number_as_the_description_of_a_scope',
      row: '  - { id: o, type: oauth2, flows: { password: { tokenUrl: "https://a.example/t", scopes: { read: 5 } } } }',
      location: 'security[0].flows.password.scopes.read',
      message: BAD
    },
    { name: 'an_empty_list_of_scopes', row: '  - { id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [] }', location: 'security[0].scopes', message: BAD },
    { name: 'a_number_as_the_only_scope', row: '  - { id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [5] }', location: 'security[0].scopes[0]', message: BAD },
    { name: 'a_text_as_a_scheme', row: '  - aaa', location: 'security[0]', message: BAD }
  ])('returns a problem for $name', ({ row, location, message }) => {
    expect(fromYaml(secured(row))).toEqual({ ok: false, problems: [{ location, line: 5, message }] })
  })

  it.each([
    { name: 'an_empty_list_of_schemes', row: 'security: []' },
    { name: 'a_text_as_security', row: 'security: aaa' }
  ])('returns a problem for $name', ({ row }) => {
    expect(fromYaml(doc(row))).toEqual({ ok: false, problems: [{ location: 'security', line: 4, message: BAD }] })
  })

  it('returns a problem for a flow written twice', () => {
    const text = secured('  - id: o', '    type: oauth2', '    flows:', '      password: { tokenUrl: "https://a.example/t", scopes: {} }', '      password: { tokenUrl: "https://a.example/t", scopes: {} }')

    expect(fromYaml(text)).toEqual({ ok: false, problems: [{ location: 'security[0].flows.password', line: 9, message: duplicate('password') }] })
  })
})

describe('fromYaml of the style of an item and of the form of the request body', () => {
  const queryItem = (...rows: string[]): string => doc('input:', '  query:', '    abc:', '      required: false', ...rows.map((row) => `      ${row}`))
  const draft = (fields: object) =>
    validDraft({ input: [{ location: 'query', items: [item('abc', { required: false, schema: schema({ type: 'array', items: schema({ type: 'string' }) }), ...fields })] }] })

  it.each([
    { name: 'the_style_form', style: 'form' },
    { name: 'the_style_csv', style: 'csv' },
    { name: 'the_style_deepObject', style: 'deepObject' },
    { name: 'the_style_json', style: 'json' }
  ])('returns the draft for $name', ({ style }) => {
    expect(fromYaml(queryItem(`style: ${style}`, 'schema: { type: array, items: { type: string } }'))).toEqual({ ok: true, draft: draft({ style }), comments: false })
  })

  it.each([
    { name: 'the_form_type', type: 'application/x-www-form-urlencoded' },
    { name: 'the_json_type', type: 'application/json' }
  ])('returns the draft for $name', ({ type }) => {
    expect(fromYaml(doc(`requestContentType: ${type}`))).toEqual({ ok: true, draft: validDraft({ requestContentType: type as 'application/json' }), comments: false })
  })

  it('returns a problem for a style outside the list', () => {
    expect(fromYaml(queryItem('style: pipeDelimited', 'schema: { type: array, items: { type: string } }'))).toEqual({
      ok: false,
      problems: [{ location: 'input.query.abc.style', line: 8, message: BAD }]
    })
  })

  it('returns a problem for a type of the request body outside the list', () => {
    expect(fromYaml(doc('requestContentType: multipart/form-data'))).toEqual({ ok: false, problems: [{ location: 'requestContentType', line: 4, message: BAD }] })
  })
})
