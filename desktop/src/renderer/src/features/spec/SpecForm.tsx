import type { FormEvent, SyntheticEvent } from 'react'
import { documentStore } from '@/lib/document-state'
import { BasicFields } from './BasicFields'
import { BlockErrors } from './fields'
import { InputSection } from './InputSection'
import { OutputSection } from './ResponseEditor'
import { RulesSection } from './RulesSection'
import { specStore, useSpec } from './store'

/** The length of the selected text when a text field holds the selection, else null. */
function selectionLength(target: EventTarget): number | null {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null
  return (target.selectionEnd ?? 0) - (target.selectionStart ?? 0)
}

/** The document: the spec of one endpoint as a form in four groups. */
export function SpecForm() {
  const { draft } = useSpec()
  const onChange = (next: typeof draft, key?: string) => specStore.update(next, key)
  const selected = (event: SyntheticEvent) => {
    const length = selectionLength(event.target)
    if (length !== null) documentStore.setSelection(length)
  }
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => event.preventDefault()}
      onSelect={selected}
      onBlur={(event) => selectionLength(event.target) !== null && documentStore.setSelection(0)}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-4 py-6 sm:px-6">
        <BlockErrors location="" />
        <BasicFields draft={draft} onChange={onChange} />
        <InputSection draft={draft} onChange={onChange} />
        <RulesSection draft={draft} onChange={onChange} />
        <OutputSection draft={draft} onChange={onChange} />
      </div>
    </form>
  )
}
