import { describe, expect, it } from 'vitest'
import { decideKey } from '../../../../src/renderer/src/lib/commands'

const base = { key: 'Ctrl+S', repeat: false, listed: true, field: false, inDocument: false, enabled: true }
const NONE = { prevent: false, action: 'none' }
const RUN = { prevent: true, action: 'run' }

describe('decideKey', () => {
  it.each([
    { name: 'key_no_command_lists', input: { ...base, listed: false }, expected: NONE },
    { name: 'copy_in_field_outside_document', input: { ...base, key: 'Ctrl+C', field: true }, expected: NONE },
    { name: 'undo_in_field_outside_document', input: { ...base, key: 'Ctrl+Z', field: true }, expected: NONE },
    { name: 'undo_in_document_field', input: { ...base, key: 'Ctrl+Z', field: true, inDocument: true }, expected: RUN },
    { name: 'redo_in_document_field', input: { ...base, key: 'Ctrl+Y', field: true, inDocument: true }, expected: RUN },
    { name: 'undo_in_document_field_repeating', input: { ...base, key: 'Ctrl+Z', field: true, inDocument: true, repeat: true }, expected: RUN },
    { name: 'undo_in_document_field_disabled', input: { ...base, key: 'Ctrl+Z', field: true, inDocument: true, enabled: false }, expected: RUN },
    { name: 'redo_in_document_field_repeating', input: { ...base, key: 'Ctrl+Y', field: true, inDocument: true, repeat: true }, expected: RUN },
    { name: 'redo_in_document_field_disabled', input: { ...base, key: 'Ctrl+Y', field: true, inDocument: true, enabled: false }, expected: RUN },
    { name: 'copy_in_document_field', input: { ...base, key: 'Ctrl+C', field: true, inDocument: true }, expected: { prevent: false, action: 'announce' } },
    { name: 'copy_in_document_field_repeating', input: { ...base, key: 'Ctrl+C', field: true, inDocument: true, repeat: true }, expected: NONE },
    { name: 'copy_in_document_field_disabled', input: { ...base, key: 'Ctrl+C', field: true, inDocument: true, enabled: false }, expected: NONE },
    { name: 'save_outside_a_field', input: base, expected: RUN },
    { name: 'save_outside_a_field_repeating', input: { ...base, repeat: true }, expected: NONE },
    { name: 'save_in_a_field', input: { ...base, field: true }, expected: RUN },
    { name: 'save_disabled', input: { ...base, enabled: false }, expected: RUN },
    { name: 'copy_outside_a_field', input: { ...base, key: 'Ctrl+C' }, expected: RUN },
    { name: 'copy_outside_a_field_disabled', input: { ...base, key: 'Ctrl+C', enabled: false }, expected: NONE },
    { name: 'undo_outside_a_field', input: { ...base, key: 'Ctrl+Z' }, expected: RUN },
    { name: 'undo_outside_a_field_disabled', input: { ...base, key: 'Ctrl+Z', enabled: false }, expected: NONE }
  ])('returns the decision for $name', ({ input, expected }) => {
    expect(decideKey(input)).toEqual(expected)
  })
})
