import type { CheckError } from '../../../../shared/spec/check'

/** The field or block that shows an error: `kind` and the registered location. */
export interface Owner {
  kind: 'field' | 'block'
  location: string
}

export interface ShownError {
  owner: Owner
  message: string
}

/** Whether `location` equals `container` or lies inside it, at a `.` or `[` boundary. The empty container holds every location. */
export function isWithin(location: string, container: string): boolean {
  if (container === '') return true
  if (!location.startsWith(container)) return false
  if (location.length === container.length) return true
  const next = location[container.length]
  return next === '.' || next === '['
}

/** The longest registered location that holds `location`; a field wins a tie with a block, and the root block holds the rest. */
export function ownerOf(location: string, fields: readonly string[], blocks: readonly string[]): Owner {
  let best: Owner = { kind: 'block', location: '' }
  for (const candidate of blocks) {
    if (isWithin(location, candidate) && candidate.length > best.location.length) best = { kind: 'block', location: candidate }
  }
  for (const candidate of fields) {
    if (isWithin(location, candidate) && candidate.length >= best.location.length) best = { kind: 'field', location: candidate }
  }
  return best
}

/**
 * The errors the form shows. A field's error shows when `showAll` is set or its field is touched; a block's error shows
 * when `showAll` is set or a touched location lies inside the block.
 */
export function shownErrors(
  errors: readonly CheckError[],
  fields: Iterable<string>,
  blocks: Iterable<string>,
  touched: ReadonlySet<string>,
  showAll: boolean
): ShownError[] {
  const fieldList = Array.from(fields)
  const blockList = Array.from(blocks)
  const out: ShownError[] = []
  for (const error of errors) {
    const owner = ownerOf(error.location, fieldList, blockList)
    const shown =
      showAll ||
      (owner.kind === 'field' ? touched.has(owner.location) : Array.from(touched).some((t) => isWithin(t, owner.location)))
    if (shown) out.push({ owner, message: error.message })
  }
  return out
}
