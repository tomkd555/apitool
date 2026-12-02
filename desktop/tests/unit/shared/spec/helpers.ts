import {
  emptyDraft,
  emptyResponse,
  emptySchema,
  type ItemDraft,
  type ResponseDraft,
  type RuleDraft,
  type SchemaDraft,
  type SpecDraft
} from '../../../../src/shared/spec/draft'

export function schema(fields: Partial<SchemaDraft>): SchemaDraft {
  return { ...emptySchema(), ...fields }
}

export function item(name: string, fields: Partial<ItemDraft> = {}): ItemDraft {
  return { name, required: true, schema: schema({ type: 'string' }), examples: null, ...fields }
}

export function response(status: string, fields: Partial<SchemaDraft> = { type: 'string' }): ResponseDraft {
  return { ...emptyResponse(), status, schema: schema(fields) }
}

export function rule(fields: Partial<RuleDraft>): RuleDraft {
  return { id: 'abc', when: [], require: [], forbid: [], response: null, ...fields }
}

/** A draft that apitool accepts, with the given fields replaced. */
export function validDraft(fields: Partial<SpecDraft> = {}): SpecDraft {
  return {
    ...emptyDraft(),
    endpoint: 'abc',
    method: 'GET',
    path: '/abc',
    output: { accepted: response('200'), rejected: response('400') },
    ...fields
  }
}
