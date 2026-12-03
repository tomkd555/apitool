import { describe, expect, it } from 'vitest'
import { categoryOf, isWithin, ownerOf, shownErrors } from '../../../../../src/renderer/src/features/spec/ownership'

describe('isWithin', () => {
  it.each([
    { name: 'equal', location: 'input.body.abc', container: 'input.body.abc', expected: true },
    { name: 'after_a_dot', location: 'input.body.abc.schema', container: 'input.body.abc', expected: true },
    { name: 'after_a_bracket', location: 'rules[0].when', container: 'rules', expected: true },
    { name: 'index_boundary', location: 'rules[10].id', container: 'rules[1]', expected: false },
    { name: 'longer_name', location: 'input.body.abcd', container: 'input.body.abc', expected: false },
    { name: 'another_branch', location: 'output.accepted', container: 'input', expected: false },
    { name: 'root_holds_all', location: 'path', container: '', expected: true },
    { name: 'root_holds_root', location: '', container: '', expected: true },
    { name: 'container_longer', location: 'rules', container: 'rules[0]', expected: false }
  ])('returns $expected for $name', ({ location, container, expected }) => {
    expect(isWithin(location, container)).toEqual(expected)
  })
})

describe('ownerOf', () => {
  it.each([
    {
      name: 'equal_field',
      location: 'input.body.abc.schema.minimum',
      fields: ['input.body.abc.schema.minimum', 'input.body.abc'],
      blocks: ['input.body.abc.schema', 'input.body'],
      expected: { kind: 'field', location: 'input.body.abc.schema.minimum' }
    },
    {
      name: 'prefix_block_longer_than_prefix_field',
      location: 'input.body.abc.schema',
      fields: ['input.body.abc'],
      blocks: ['input.body.abc.schema', 'input.body'],
      expected: { kind: 'block', location: 'input.body.abc.schema' }
    },
    {
      name: 'prefix_field',
      location: 'rules[0].require[1]',
      fields: ['rules[0].require', 'rules[0].id'],
      blocks: ['rules[0]'],
      expected: { kind: 'field', location: 'rules[0].require' }
    },
    {
      name: 'field_wins_a_tie',
      location: 'input.body.abc',
      fields: ['input.body.abc'],
      blocks: ['input.body.abc'],
      expected: { kind: 'field', location: 'input.body.abc' }
    },
    {
      name: 'nearest_block',
      location: 'rules[1].when',
      fields: ['rules[0].id'],
      blocks: ['rules[0]', 'rules[1]'],
      expected: { kind: 'block', location: 'rules[1]' }
    },
    {
      name: 'index_boundary',
      location: 'rules[10].id',
      fields: [],
      blocks: ['rules[1]'],
      expected: { kind: 'block', location: '' }
    },
    {
      name: 'nothing_registered',
      location: 'output',
      fields: [],
      blocks: [],
      expected: { kind: 'block', location: '' }
    },
    {
      name: 'empty_location',
      location: '',
      fields: ['endpoint'],
      blocks: [''],
      expected: { kind: 'block', location: '' }
    }
  ])('returns the owner for $name', ({ location, fields, blocks, expected }) => {
    expect(ownerOf(location, fields, blocks)).toEqual(expected)
  })
})

describe('shownErrors', () => {
  const fields = ['endpoint', 'input.body.abc.schema.minimum']
  const blocks = ['', 'input.body.abc.schema']

  it.each([
    {
      name: 'untouched_field',
      errors: [{ location: 'endpoint', message: 'aaa' }],
      touched: [] as string[],
      showAll: false,
      expected: []
    },
    {
      name: 'touched_field',
      errors: [{ location: 'endpoint', message: 'aaa' }],
      touched: ['endpoint'],
      showAll: false,
      expected: [{ owner: { kind: 'field', location: 'endpoint' }, message: 'aaa' }]
    },
    {
      name: 'another_field_touched',
      errors: [{ location: 'endpoint', message: 'aaa' }],
      touched: ['input.body.abc.schema.minimum'],
      showAll: false,
      expected: []
    },
    {
      name: 'show_all',
      errors: [{ location: 'endpoint', message: 'aaa' }],
      touched: [] as string[],
      showAll: true,
      expected: [{ owner: { kind: 'field', location: 'endpoint' }, message: 'aaa' }]
    },
    {
      name: 'block_with_a_touched_field_inside',
      errors: [{ location: 'input.body.abc.schema', message: 'bbb' }],
      touched: ['input.body.abc.schema.minimum'],
      showAll: false,
      expected: [{ owner: { kind: 'block', location: 'input.body.abc.schema' }, message: 'bbb' }]
    },
    {
      name: 'block_with_no_touched_field_inside',
      errors: [{ location: 'input.body.abc.schema', message: 'bbb' }],
      touched: ['endpoint'],
      showAll: false,
      expected: []
    },
    {
      name: 'root_block_after_any_touch',
      errors: [{ location: '', message: 'ccc' }],
      touched: ['endpoint'],
      showAll: false,
      expected: [{ owner: { kind: 'block', location: '' }, message: 'ccc' }]
    },
    {
      name: 'root_block_without_touch',
      errors: [{ location: '', message: 'ccc' }],
      touched: [] as string[],
      showAll: false,
      expected: []
    }
  ])('returns the shown errors for $name', ({ errors, touched, showAll, expected }) => {
    expect(shownErrors(errors, fields, blocks, new Set(touched), showAll)).toEqual(expected)
  })
})

describe('categoryOf', () => {
  it.each([
    { name: 'endpoint', location: 'endpoint', expected: 'basic' },
    { name: 'method', location: 'method', expected: 'basic' },
    { name: 'path', location: 'path', expected: 'basic' },
    { name: 'combination', location: 'combination', expected: 'basic' },
    { name: 'language', location: 'language', expected: 'basic' },
    { name: 'platform', location: 'platform', expected: 'basic' },
    { name: 'item_under_input', location: 'input.body.abc.schema.type', expected: 'input' },
    { name: 'item_named_rules_under_input', location: 'input.body.rules', expected: 'input' },
    { name: 'rule', location: 'rules[0].when', expected: 'rules' },
    { name: 'response', location: 'output.accepted.status', expected: 'output' },
    { name: 'whole_file', location: '', expected: null }
  ])('returns $expected for $name', ({ location, expected }) => {
    expect(categoryOf(location)).toEqual(expected)
  })
})
