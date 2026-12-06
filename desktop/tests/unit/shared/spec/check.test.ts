import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptyDraft, emptyScheme, type SecurityDraft } from '../../../../src/shared/spec/draft'
import { check, countItems } from '../../../../src/shared/spec/check'
import { fromYaml } from '../../../../src/shared/spec/fromYaml'
import { item, response, rule, schema, validDraft } from './helpers'

const body = (...items: ReturnType<typeof item>[]) => [{ location: 'body' as const, items }]
const object = (...names: string[]) =>
  schema({ type: 'object', properties: names.map((name) => ({ name, schema: schema({ type: 'string' }) })) })

describe('check', () => {
  it.each([
    {
      name: 'item_name_twice',
      draft: validDraft({ input: body(item('abc'), item('abc')) }),
      expected: [
        {
          location: 'input.body.abc',
          message: 'The item name "abc" appears more than once. Keep each item name unique in the spec file.'
        }
      ]
    },
    {
      name: 'property_name_twice',
      draft: validDraft({ input: body(item('abc', { schema: object('ghi', 'ghi') })) }),
      expected: [{ location: 'input.body.abc.schema.properties.ghi', message: 'The property name "ghi" appears more than once.' }]
    },
    {
      name: 'property_name_twice_in_a_response',
      draft: validDraft({ output: { accepted: response('200', object('ghi', 'ghi')), rejected: response('400') } }),
      expected: [{ location: 'output.accepted.schema.properties.ghi', message: 'The property name "ghi" appears more than once.' }]
    },
    {
      name: 'when_row_twice',
      draft: validDraft({
        rules: [
          rule({
            when: [
              { item: 'abc', value: 'a', kind: 'string' },
              { item: 'abc', value: 'b', kind: 'string' }
            ],
            forbid: ['def']
          })
        ]
      }),
      expected: [{ location: 'rules[0].when.abc', message: 'The item "abc" appears more than once in one rule.' }]
    },
    {
      name: 'duplicates_hide_the_other_errors',
      draft: validDraft({ endpoint: 'ABC', input: body(item('abc'), item('abc')) }),
      expected: [
        {
          location: 'input.body.abc',
          message: 'The item name "abc" appears more than once. Keep each item name unique in the spec file.'
        }
      ]
    }
  ])('returns the duplicate names alone: $name', ({ draft, expected }) => {
    expect(check(draft)).toEqual(expected)
  })

  it.each([
    {
      name: 'minimum_above_maximum',
      draft: validDraft({
        input: body(item('abc', { schema: schema({ type: 'integer', minimum: '10', maximum: '5' }) }))
      }),
      expected: [{ location: 'input.body.abc.schema', message: 'Write an upper bound that is at least the lower bound.' }]
    },
    {
      name: 'unknown_status',
      draft: validDraft({ output: { accepted: response('99'), rejected: response('400') } }),
      expected: [{ location: 'output.accepted.status', message: 'Write an integer from 100 to 599 for "status".' }]
    },
    {
      name: 'method_not_chosen',
      draft: validDraft({ method: '' }),
      expected: [
        { location: 'method', message: 'Write one of GET, PUT, POST, DELETE, OPTIONS, HEAD, PATCH, TRACE, QUERY for "method".' }
      ]
    }
  ])('returns the error apitool gives: $name', ({ draft, expected }) => {
    expect(check(draft)).toEqual(expected)
  })

  it('returns the rule conflict that the pattern table reports', () => {
    const draft = validDraft({
      input: body(
        item('abc', { schema: schema({ type: 'string', enum: ['free', 'pro'] }) }),
        item('def', { required: false })
      ),
      rules: [
        rule({ id: 'aaa', when: [{ item: 'abc', value: 'free', kind: 'string' }], require: ['def'] }),
        rule({ id: 'bbb', when: [{ item: 'abc', value: 'free', kind: 'string' }], forbid: ['def'] })
      ]
    })

    expect(check(draft)).toEqual(
      expect.arrayContaining([
        { location: expect.stringMatching(/^rules\[[01]\]$/), message: expect.stringContaining('meets every rule') }
      ])
    )
  })

  it.each([
    { name: 'minimal_draft', draft: validDraft() },
    {
      name: 'users_create_fixture',
      draft: (() => {
        const result = fromYaml(
          readFileSync(fileURLToPath(new URL('../../../../../tests/fixtures/specs/users.create.yaml', import.meta.url)), 'utf8')
        )
        if (!result.ok) throw new Error('fixture refused')
        return result.draft
      })()
    }
  ])('returns no error for a valid draft: $name', ({ draft }) => {
    expect(check(draft)).toEqual([])
  })
})

describe('countItems', () => {
  it.each([
    { name: 'empty_draft', draft: emptyDraft(), expected: 0 },
    {
      name: 'items_across_locations',
      draft: validDraft({
        input: [
          { location: 'path', items: [item('abc')] },
          { location: 'query', items: [] },
          { location: 'body', items: [item('def'), item('ghi')] }
        ]
      }),
      expected: 3
    },
    {
      name: 'properties_do_not_count',
      draft: validDraft({ input: body(item('abc', { schema: object('def', 'ghi') })) }),
      expected: 1
    }
  ])('returns the number of items under the locations: $name', ({ draft, expected }) => {
    expect(countItems(draft)).toBe(expected)
  })
})

describe('check of the responses beside accepted and rejected', () => {
  const others = (...named: Array<[string, ReturnType<typeof response>]>) =>
    validDraft({ output: { accepted: response('200'), rejected: response('400'), others: named.map(([name, fields]) => ({ name, ...fields })) } })

  it.each([
    { name: 'one_name_on_two_responses', draft: others(['abc', response('404')], ['abc', response('410')]), repeated: 'abc' },
    { name: 'the_name_accepted', draft: others(['accepted', response('404')]), repeated: 'accepted' }
  ])('returns an error that names the response for $name', ({ draft, repeated }) => {
    expect(check(draft)).toEqual([{ location: `output.${repeated}`, message: expect.stringContaining(`"${repeated}"`) }])
  })

  it('returns the property name that the schema of another response holds twice', () => {
    const draft = others(['abc', { status: '404', schema: object('ghi', 'ghi') }])

    expect(check(draft)).toEqual([{ location: 'output.abc.schema.properties.ghi', message: expect.stringContaining('"ghi"') }])
  })

  it.each([
    { name: 'a_name_with_an_upper_case_letter', draft: others(['Abc', response('404')]), location: 'output.Abc' },
    { name: 'the_status_of_accepted', draft: others(['abc', response('200')]), location: 'output.abc.status' }
  ])('returns the error apitool reports for $name', ({ draft, location }) => {
    expect(check(draft).map((error) => error.location)).toEqual([location])
  })

  it('returns no error for a valid draft with another response', () => {
    expect(check(others(['not_found', response('404')]))).toEqual([])
  })
})

describe('check of the headers of a response', () => {
  const header = (name: string, type: 'integer' | 'array') => ({ name, required: true, schema: schema({ type, ...(type === 'array' ? { items: schema({ type: 'string' }) } : {}) }) })
  const withHeaders = (...headers: ReturnType<typeof header>[]) =>
    validDraft({ output: { accepted: { ...response('200'), headers }, rejected: response('400') } })

  it('returns an error that names the header for one name on two headers', () => {
    expect(check(withHeaders(header('X-Count', 'integer'), header('X-Count', 'integer')))).toEqual([
      { location: 'output.accepted.headers.X-Count', message: expect.stringContaining('"X-Count"') }
    ])
  })

  it('returns the error apitool reports for a header of the type array', () => {
    expect(check(withHeaders(header('X-Tags', 'array'))).map((error) => error.location)).toEqual(['output.accepted.headers.X-Tags.schema.type'])
  })

  it.each([
    { name: 'a_response_with_a_header', draft: withHeaders(header('X-Count', 'integer')) },
    { name: 'a_response_without_a_body', draft: validDraft({ output: { accepted: { status: '204', schema: schema({}) }, rejected: response('400') } }) }
  ])('returns no error for a valid draft: $name', ({ draft }) => {
    expect(check(draft)).toEqual([])
  })
})

describe('check of security', () => {
  const scheme = (fields: object) => ({ ...emptyScheme(), ...fields })
  const password = (scopes: Array<{ name: string; description: string }>) => ({ name: 'password', authorizationUrl: '', tokenUrl: 'https://a.example/t', refreshUrl: '', scopes })
  const secured = (...schemes: object[]) => validDraft({ security: schemes as SecurityDraft[] })

  it('returns an error that names the scope for one name on two scopes of a flow', () => {
    const flows = [password([{ name: 'read', description: 'aaa' }, { name: 'read', description: 'bbb' }])]

    expect(check(secured(scheme({ id: 'o', type: 'oauth2', flows })))).toEqual([
      { location: 'security[0].flows.password.scopes.read', message: expect.stringContaining('"read"') }
    ])
  })

  it.each([
    { name: 'an_api_key_without_a_name', draft: secured(scheme({ id: 'k', type: 'apiKey', in: 'header' })), expected: ['security[0]'] },
    { name: 'a_scheme_without_a_type', draft: secured(scheme({ id: 'k' })), expected: ['security[0].type'] },
    { name: 'an_empty_tag', draft: validDraft({ tags: [''] }), expected: ['tags'] }
  ])('returns the error apitool reports for $name', ({ draft, expected }) => {
    expect(check(draft).map((error) => error.location)).toEqual(expected)
  })

  it.each([
    { name: 'an_api_key', draft: secured(scheme({ id: 'k', type: 'apiKey', in: 'header', name: 'X-Key' })) },
    { name: 'an_http_scheme', draft: secured(scheme({ id: 'h', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })) },
    { name: 'an_openid_connect_scheme', draft: secured(scheme({ id: 'c', type: 'openIdConnect', openIdConnectUrl: 'https://a.example/c' })) },
    { name: 'an_oauth2_scheme', draft: secured(scheme({ id: 'o', type: 'oauth2', flows: [password([{ name: 'read', description: 'aaa' }])], scopes: ['read'] })) },
    { name: 'the_keys_for_the_documents', draft: validDraft({ summary: 'aaa', description: 'bbb', tags: ['ccc'], deprecated: true }) }
  ])('returns no error for a valid draft: $name', ({ draft }) => {
    expect(check(draft)).toEqual([])
  })
})

describe('check of query styles and of the form of the request body', () => {
  const styled = (style: 'form' | 'csv' | 'deepObject', type: 'array' | 'integer') =>
    validDraft({ input: [{ location: 'query', items: [item('abc', { required: false, style, schema: schema({ type, ...(type === 'array' ? { items: schema({ type: 'string' }) } : {}) }) })] }] })

  it.each([
    { name: 'the_style_form_on_an_integer', draft: styled('form', 'integer'), expected: ['input.query.abc.style'] },
    { name: 'the_form_type_without_a_body', draft: validDraft({ requestContentType: 'application/x-www-form-urlencoded' }), expected: ['requestContentType'] }
  ])('returns the error apitool reports for $name', ({ draft, expected }) => {
    expect(check(draft).map((error) => error.location)).toEqual(expected)
  })

  it.each([
    { name: 'the_style_form_on_an_array', draft: styled('form', 'array') },
    { name: 'the_style_deepObject_on_an_array', draft: styled('deepObject', 'array') },
    { name: 'the_form_type_with_a_body', draft: validDraft({ method: 'POST', requestContentType: 'application/x-www-form-urlencoded', input: [{ location: 'body', items: [item('abc')] }] }) },
    {
      name: 'a_property_name_with_separators',
      draft: validDraft({ method: 'POST', input: [{ location: 'body', items: [item('abc', { schema: schema({ type: 'object', properties: [{ name: 'a.b:c', schema: schema({ type: 'string' }) }] }) })] }] })
    }
  ])('returns no error for a valid draft: $name', ({ draft }) => {
    expect(check(draft)).toEqual([])
  })
})
