import { ApitoolError } from '@apitool/core/errors'
import { parseSpec } from '@apitool/core/load'
import { buildMatrix } from '@apitool/core/matrix'
import type { ResponseDraft, SchemaDraft, SpecDraft } from './draft'
import { toYaml } from './toYaml'

export interface CheckError {
  location: string
  message: string
}

/** The names that occur more than once, each once, in order of first repeat. */
function repeated(names: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of names) {
    if (seen.has(name) && !out.includes(name)) out.push(name)
    seen.add(name)
  }
  return out
}

function propertyDuplicates(schema: SchemaDraft, location: string, out: CheckError[]): void {
  for (const name of repeated(schema.properties.map((p) => p.name))) {
    out.push({ location: `${location}.properties.${name}`, message: `The property name "${name}" appears more than once.` })
  }
  for (const property of schema.properties) propertyDuplicates(property.schema, `${location}.properties.${property.name}`, out)
  if (schema.items) propertyDuplicates(schema.items, `${location}.items`, out)
  for (const pattern of repeated(schema.patternProperties.map((p) => p.pattern))) {
    out.push({ location: `${location}.patternProperties.${pattern}`, message: `The pattern "${pattern}" appears more than once.` })
  }
  for (const entry of schema.patternProperties) propertyDuplicates(entry.schema, `${location}.patternProperties.${entry.pattern}`, out)
  if (schema.not) propertyDuplicates(schema.not, `${location}.not`, out)
  schema.members.forEach((member, index) => propertyDuplicates(member, `${location}.${schema.type}[${index}]`, out))
  if (schema.discriminator) {
    for (const key of repeated(schema.discriminator.mapping.map((row) => row.key))) {
      out.push({ location: `${location}.discriminator.mapping.${key}`, message: `The mapping key "${key}" appears more than once.` })
    }
  }
}

function duplicates(draft: SpecDraft): CheckError[] {
  const out: CheckError[] = []
  const definitions = draft.definitions ?? []
  for (const name of repeated(definitions.map((definition) => definition.name))) {
    out.push({ location: `definitions.${name}`, message: `The definition name "${name}" appears more than once.` })
  }
  for (const definition of definitions) propertyDuplicates(definition.schema, `definitions.${definition.name}`, out)
  for (const location of draft.input) {
    for (const name of repeated(location.items.map((i) => i.name))) {
      out.push({
        location: `input.${location.location}.${name}`,
        message: `The item name "${name}" appears more than once. Keep each item name unique in the spec file.`
      })
    }
    for (const item of location.items) propertyDuplicates(item.schema, `input.${location.location}.${item.name}.schema`, out)
  }
  draft.rules.forEach((rule, index) => {
    for (const name of repeated(rule.when.map((w) => w.item))) {
      out.push({
        location: `rules[${index}].when.${name}`,
        message: `The item "${name}" appears more than once in one rule.`
      })
    }
    if (rule.response) propertyDuplicates(rule.response.schema, `rules[${index}].response.schema`, out)
  })
  const schemes = draft.security ?? []
  schemes.forEach((scheme, index) => {
    for (const flow of scheme.flows) {
      for (const name of repeated(flow.scopes.map((scope) => scope.name))) {
        out.push({
          location: `security[${index}].flows.${flow.name}.scopes.${name}`,
          message: `The scope "${name}" appears more than once in one flow.`
        })
      }
    }
  })
  const others = draft.output.others ?? []
  for (const name of repeated(['accepted', 'rejected', ...others.map((other) => other.name)])) {
    out.push({ location: `output.${name}`, message: `The response name "${name}" appears more than once.` })
  }
  const outputs: Array<[string, ResponseDraft]> = [
    ['output.accepted', draft.output.accepted],
    ['output.rejected', draft.output.rejected],
    ...others.map((other): [string, ResponseDraft] => [`output.${other.name}`, other])
  ]
  const responses = [...outputs]
  draft.rules.forEach((rule, index) => {
    if (rule.response) responses.push([`rules[${index}].response`, rule.response])
  })
  for (const [location, response] of responses) {
    for (const name of repeated((response.headers ?? []).map((header) => header.name))) {
      out.push({ location: `${location}.headers.${name}`, message: `The header name "${name}" appears more than once.` })
    }
  }
  for (const [location, response] of outputs) {
    propertyDuplicates(response.schema, `${location}.schema`, out)
  }
  return out
}

/** The errors `apitool register-endpoint` reports for the draft, or the repeated names a file cannot hold. */
export function check(draft: SpecDraft): CheckError[] {
  const names = duplicates(draft)
  if (names.length > 0) return names
  try {
    buildMatrix(parseSpec(toYaml(draft)))
    return []
  } catch (error) {
    if (error instanceof ApitoolError) {
      return error.errors.map((e) => ({ location: e.location ?? '', message: e.message }))
    }
    throw error
  }
}

/** The number of items directly under the locations. */
export function countItems(draft: SpecDraft): number {
  return draft.input.reduce((sum, location) => sum + location.items.length, 0)
}
