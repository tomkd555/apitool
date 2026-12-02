// iotest: strict

import { describe, expect, it } from 'vitest'
import { isCommandEnter } from '../../../../src/renderer/src/lib/keys'

describe('isCommandEnter', () => {
  it.each([
    // source: src/renderer/src/lib/keys.ts "Whether the key press is an Enter that runs a command"
    { name: 'plain_enter', event: { key: 'Enter', isComposing: false, keyCode: 13 }, expected: true },
    // source: src/renderer/src/lib/keys.ts "The Enter that confirms an IME conversion ... carries isComposing"
    { name: 'enter_while_composing', event: { key: 'Enter', isComposing: true, keyCode: 13 }, expected: false },
    // source: src/renderer/src/lib/keys.ts "carries ... keyCode 229, and this function returns false for it"
    { name: 'enter_with_key_code_229', event: { key: 'Enter', isComposing: false, keyCode: 229 }, expected: false },
    // source: src/renderer/src/lib/keys.ts "Whether the key press is an Enter"
    { name: 'another_key', event: { key: 'a', isComposing: false, keyCode: 65 }, expected: false }
  ])('returns $expected for $name', ({ event, expected }) => {
    expect(isCommandEnter(event)).toEqual(expected)
  })
})
