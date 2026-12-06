import { describe, expect, it } from 'vitest'
import { emptyDraft, emptySchema } from '../../../../../src/shared/spec/draft'
import {
  addMapping,
  addMember,
  changeKind,
  definitionNames,
  kindOf,
  newDefinition,
  removeMapping,
  removeMember,
  setMapping,
  setPropertyName,
  withDefinitions
} from '../../../../../src/renderer/src/features/spec/edits'
import { categoryOf } from '../../../../../src/renderer/src/features/spec/ownership'
import { schema } from '../../../shared/spec/helpers'

describe('changeKind to a form', () => {
  it.each(['$ref', 'allOf', 'anyOf', 'oneOf'] as const)('starts from the empty schema and keeps the keys for the documents: %s', (kind) => {
    const before = schema({ type: 'integer', title: 'aaa', description: 'bbb', deprecated: true, minimum: '1', nullable: true })

    expect(changeKind(before, kind)).toEqual({
      ...emptySchema(),
      type: kind,
      title: 'aaa',
      description: 'bbb',
      deprecated: true,
      members: kind === '$ref' ? [] : [emptySchema(), emptySchema()]
    })
  })

  it('drops the members and the reference with the form', () => {
    const before = schema({ type: 'oneOf', members: [emptySchema(), emptySchema()], discriminator: { propertyName: 'abc', mapping: [] }, ref: '' })

    expect(changeKind(before, 'string')).toEqual({ ...emptySchema(), type: 'string' })
  })

  it.each(['$ref', 'allOf', 'anyOf', 'oneOf'] as const)('is the kind of the schema: %s', (kind) => {
    expect(kindOf(schema({ type: kind }))).toBe(kind)
  })
})

describe('addMember and removeMember', () => {
  it('adds an empty schema at the end', () => {
    const member = schema({ type: 'string' })

    expect(addMember(schema({ type: 'anyOf', members: [member] })).members).toEqual([member, emptySchema()])
  })

  it('removes the member at the index', () => {
    const [first, second, third] = [schema({ type: 'string' }), schema({ type: 'integer' }), schema({ type: 'boolean' })]

    expect(removeMember(schema({ type: 'allOf', members: [first, second, third] }), 1).members).toEqual([first, third])
  })
})

describe('the discriminator edits', () => {
  const oneOf = schema({ type: 'oneOf', members: [emptySchema(), emptySchema()] })

  it('holds the property name with an empty mapping', () => {
    expect(setPropertyName(oneOf, 'abc').discriminator).toEqual({ propertyName: 'abc', mapping: [] })
  })

  it('is null again after the property name is emptied and no row remains', () => {
    expect(setPropertyName(setPropertyName(oneOf, 'abc'), '').discriminator).toBeNull()
  })

  it('adds an empty row to a schema without a discriminator', () => {
    expect(addMapping(oneOf).discriminator).toEqual({ propertyName: '', mapping: [{ key: '', ref: '' }] })
  })

  it('replaces the row at the index', () => {
    const two = addMapping(addMapping(setPropertyName(oneOf, 'abc')))

    expect(setMapping(two, 1, { key: 'def', ref: 'Ghi' }).discriminator?.mapping).toEqual([{ key: '', ref: '' }, { key: 'def', ref: 'Ghi' }])
  })

  it('removes the row at the index and keeps the property name', () => {
    const two = setMapping(addMapping(setPropertyName(oneOf, 'abc')), 0, { key: 'def', ref: 'Ghi' })

    expect(removeMapping(two, 0).discriminator).toEqual({ propertyName: 'abc', mapping: [] })
  })

  it('is null once the last row goes without a property name', () => {
    expect(removeMapping(addMapping(oneOf), 0).discriminator).toBeNull()
  })
})

describe('withDefinitions and definitionNames', () => {
  it('has no key for an empty list', () => {
    const draft = withDefinitions(emptyDraft(), [newDefinition()])

    expect('definitions' in withDefinitions(draft, [])).toBe(false)
  })

  it('holds the list in order', () => {
    const list = [{ name: 'Abc', schema: emptySchema() }, { name: 'Def', schema: emptySchema() }]

    expect(withDefinitions(emptyDraft(), list).definitions).toEqual(list)
  })

  it('lists each named definition once, then the held name that no definition has', () => {
    const draft = withDefinitions(emptyDraft(), [
      { name: 'Abc', schema: emptySchema() },
      { name: '', schema: emptySchema() },
      { name: 'Abc', schema: emptySchema() },
      { name: 'Def', schema: emptySchema() }
    ])

    expect(definitionNames(draft, 'Ghi')).toEqual(['Abc', 'Def', 'Ghi'])
  })

  it('lists no name for a draft without definitions', () => {
    expect(definitionNames(emptyDraft())).toEqual([])
  })
})

describe('categoryOf a location under definitions', () => {
  it.each(['definitions', 'definitions.Abc', 'definitions.Abc.properties.def.allOf[1]'])('is input: %s', (location) => {
    expect(categoryOf(location)).toBe('input')
  })
})
