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
}

function duplicates(draft: SpecDraft): CheckError[] {
  const out: CheckError[] = []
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
  const responses: Array<[string, ResponseDraft]> = [
    ['output.accepted', draft.output.accepted],
    ['output.rejected', draft.output.rejected]
  ]
  for (const [location, response] of responses) propertyDuplicates(response.schema, `${location}.schema`, out)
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
