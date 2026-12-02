import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptyDraft } from '../../../../src/shared/spec/draft'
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
        { location: 'method', message: 'Write one of GET, PUT, POST, DELETE, OPTIONS, HEAD, PATCH, TRACE for "method".' }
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
