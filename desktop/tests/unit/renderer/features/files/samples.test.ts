/// <reference types="vite/client" />
/// <reference lib="dom" />
import { describe, expect, it } from 'vitest'
import { INVALID_TEXT, ORDERS_UPDATE_NAME, USERS_CREATE_TEXT, sampleFor } from '../../../../../src/renderer/src/features/files/samples'
import { check } from '../../../../../src/shared/spec/check'
import { fromYaml } from '../../../../../src/shared/spec/fromYaml'

const draftOf = (text: string) => {
  const read = fromYaml(text)
  if (!read.ok) throw new Error('the sample must open in the form')
  return read.draft
}

describe('sampleFor', () => {
  it.each([
    { name: 'doc_sample', query: '?doc=sample', content: 'orders' },
    { name: 'invalid_state', query: '?doc=sample&state=invalid', content: 'invalid' },
    { name: 'no_query', query: '', content: 'orders' },
    { name: 'search_params', query: new URLSearchParams('state=invalid'), content: 'invalid' }
  ])('returns the $content document for $name', ({ query, content }) => {
    const sample = sampleFor(query)
    expect(sample.name).toBe(ORDERS_UPDATE_NAME)
    expect(sample.path).toBe(ORDERS_UPDATE_NAME)
    expect(sample.content === INVALID_TEXT).toBe(content === 'invalid')
  })
})

describe('the sample texts', () => {
  it.each([
    { name: 'orders_update', text: sampleFor('').content, endpoint: 'orders.update' },
    { name: 'users_create', text: USERS_CREATE_TEXT, endpoint: 'users.create' },
    { name: 'invalid', text: INVALID_TEXT, endpoint: 'orders.update' }
  ])('opens $name in the form', ({ text, endpoint }) => {
    expect(draftOf(text).endpoint).toBe(endpoint)
  })

  it.each([
    { name: 'orders_update', text: sampleFor('').content },
    { name: 'users_create', text: USERS_CREATE_TEXT }
  ])('gives $name no error', ({ text }) => {
    expect(check(draftOf(text))).toEqual([])
  })

  it('gives the invalid sample an error in basic information, three items and a response', () => {
    const errors = check(draftOf(INVALID_TEXT))
    expect(errors).toEqual([
      { location: 'path', message: 'Write a path that starts with "/" for "path".' },
      { location: 'input.query.limit.schema', message: 'Write an upper bound that is at least the lower bound.' },
      {
        location: 'input.header.X-Request-Date.schema',
        message: 'Write one kind of constraint for a string: a length, enum, pattern or format.'
      },
      { location: 'input.body.count.schema', message: 'No value between the lower and the upper bound meets the constraints.' },
      { location: 'output.accepted.status', message: 'Write an integer from 100 to 599 for "status".' }
    ])
  })
})
