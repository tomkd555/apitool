import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject, type SyntheticEvent } from 'react'
import { Tabs } from '@base-ui/react/tabs'
import { countItems } from '../../../../shared/spec/check'
import { useStrings } from '@/i18n'
import { documentStore } from '@/lib/document-state'
import { cn } from '@/lib/utils'
import { BasicFields } from './BasicFields'
import { categoryStore, START_CATEGORY, useCategory } from './category'
import { useCategoryErrors } from './errors'
import { definitionNames } from './edits'
import { BlockErrors, DefinitionNames } from './fields'
import { InputSection } from './InputSection'
import { CATEGORIES, type Category } from './ownership'
import { OutputSection } from './ResponseEditor'
import { RulesSection } from './RulesSection'
import { specStore, useSpec } from './store'

/** The width from which the list of categories stands at the left of the form; under it the list lies above the form. */
const SIDE_LIST_MIN_WIDTH = 640

/** The length of the selected text when a text field holds the selection, else null. */
function selectionLength(target: EventTarget): number | null {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null
  return (target.selectionEnd ?? 0) - (target.selectionStart ?? 0)
}

/** Whether the element is at least `width` px wide. */
function useAtLeast(element: RefObject<HTMLElement | null>, width: number): boolean {
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const node = element.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [element, width])
  return wide
}

/** The document: the spec of one endpoint as a form in four categories, one shown at a time. */
export function SpecForm() {
  const strings = useStrings()
  const { form } = strings
  const { draft, opened } = useSpec()
  const category = useCategory()
  const errors = useCategoryErrors()
  const root = useRef<HTMLFormElement>(null)
  const names = useMemo(() => definitionNames(draft), [draft.definitions])
  const side = useAtLeast(root, SIDE_LIST_MIN_WIDTH)
  useEffect(() => categoryStore.set(START_CATEGORY), [opened])
  const onChange = (next: typeof draft, key?: string) => specStore.update(next, key)
  const selected = (event: SyntheticEvent) => {
    const length = selectionLength(event.target)
    if (length !== null) documentStore.setSelection(length)
  }
  const entries: Record<Category, { label: string; count: number | null }> = {
    basic: { label: form.basic, count: null },
    input: { label: form.input, count: countItems(draft) },
    rules: { label: form.rules, count: draft.rules.length },
    output: { label: form.output, count: null }
  }
  return (
    <form
      ref={root}
      noValidate
      className="min-h-full"
      onSubmit={(event: FormEvent) => event.preventDefault()}
      onSelect={selected}
      onBlur={(event) => selectionLength(event.target) !== null && documentStore.setSelection(0)}
    >
      <Tabs.Root
        value={category}
        onValueChange={(next) => categoryStore.set(next as Category)}
        orientation={side ? 'vertical' : 'horizontal'}
        className={cn('flex min-h-full', side ? 'flex-row' : 'flex-col')}
      >
        <Tabs.List
          aria-label={form.categories}
          className={cn(
            'sticky top-0 z-10 flex shrink-0 gap-1 bg-background p-2',
            side ? 'w-40 flex-col self-start' : 'flex-row flex-wrap border-b border-border'
          )}
        >
          {CATEGORIES.map((id) => (
            <Tabs.Tab
              key={id}
              value={id}
              className="flex min-h-9 items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-active:bg-muted data-active:font-semibold"
            >
              <span>{entries[id].label}</span>
              <span className="flex items-center gap-2 tabular-nums">
                {entries[id].count !== null && <span className="text-muted-foreground">{entries[id].count}</span>}
                {errors[id] > 0 && (
                  <span className="text-destructive">
                    <span className="sr-only">{strings.error}</span>
                    {errors[id]}
                  </span>
                )}
              </span>
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <div className={cn('@container/form flex min-w-0 flex-1 flex-col gap-4 px-4 py-6 sm:px-6', side && 'border-l border-border')}>
          <BlockErrors location="" />
          <DefinitionNames.Provider value={names}>
            {CATEGORIES.map((id) => (
              <Tabs.Panel key={id} value={id} keepMounted data-category={id} className="outline-none">
                {id === 'basic' && <BasicFields draft={draft} onChange={onChange} />}
                {id === 'input' && <InputSection draft={draft} onChange={onChange} />}
                {id === 'rules' && <RulesSection draft={draft} onChange={onChange} />}
                {id === 'output' && <OutputSection draft={draft} onChange={onChange} />}
              </Tabs.Panel>
            ))}
          </DefinitionNames.Provider>
        </div>
      </Tabs.Root>
    </form>
  )
}
