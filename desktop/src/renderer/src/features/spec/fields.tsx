import { useId, useRef, type ReactNode, type Ref } from 'react'
import { FormField } from '@/components/form-field'
import { useLanguage, useStrings } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBlockErrors, useFieldErrors } from './errors'
import { specStore } from './store'

/** A change of a draft part; `key` is the coalescing key of a text field. */
export type Change<T> = (next: T, key?: string) => void

export interface Option {
  value: string
  label: string
}

/** A text field reports its location as the coalescing key, or `coalesceKey` where the location moves with the text. */
export function TextField({
  label,
  value,
  onChange,
  location,
  coalesceKey,
  className,
  inputRef
}: {
  label: string
  value: string
  onChange: (value: string, key: string) => void
  location: string
  coalesceKey?: string
  className?: string
  inputRef?: Ref<HTMLInputElement>
}) {
  const errors = useFieldErrors(location)
  return (
    <FormField label={label} error={errors.join(' ') || undefined} errorLang="en" className={className}>
      {(control) => (
        <Input
          id={control.id}
          aria-invalid={control['aria-invalid']}
          aria-describedby={control['aria-describedby']}
          ref={inputRef}
          value={value}
          onChange={(event) => onChange(event.target.value, coalesceKey ?? location)}
          onBlur={() => specStore.touch(location)}
        />
      )}
    </FormField>
  )
}

/** A select whose first choice, Not selected, stands for the empty string. */
export function SelectField({
  label,
  value,
  options,
  onChange,
  location,
  className,
  triggerRef
}: {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  location: string
  className?: string
  triggerRef?: Ref<HTMLButtonElement>
}) {
  const errors = useFieldErrors(location)
  const strings = useStrings()
  const items = [{ value: null, label: strings.form.notSelected }, ...options]
  return (
    <FormField label={label} error={errors.join(' ') || undefined} errorLang="en" className={className}>
      {(control) => (
        // The select's hidden input is a sibling of the trigger; the wrapper keeps it out of the field's vertical spacing.
        <div>
          <Select value={value === '' ? null : value} onValueChange={(next) => onChange(next ?? '')} items={items}>
            <SelectTrigger
              id={control.id}
              aria-invalid={control['aria-invalid']}
              aria-describedby={control['aria-describedby']}
              ref={triggerRef}
              className="w-full min-w-0"
              onBlur={() => specStore.touch(location)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value ?? ''} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </FormField>
  )
}

/** The choices of the required-or-optional select. */
export function useRequiredOptions(): Option[] {
  const { form } = useStrings()
  return [
    { value: 'true', label: form.requiredOption },
    { value: 'false', label: form.optionalOption }
  ]
}

export function ActionButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" onClick={onClick} className="self-start">
      {children}
    </Button>
  )
}

/** The remove button; its accessible name carries the name of what it removes. */
export function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { form } = useStrings()
  return (
    <Button type="button" variant="ghost" aria-label={form.removeName(name)} onClick={onClick}>
      {form.remove}
    </Button>
  )
}

/** The messages that belong to a block, at its head; they are English under both languages. */
export function BlockErrors({ location }: { location: string }) {
  const errors = useBlockErrors(location)
  const language = useLanguage()
  return (
    <>
      {errors.map((message, index) => (
        <p key={index} role="alert" lang={language !== 'en' ? 'en' : undefined} tabIndex={-1} data-block-error="" className="rounded-sm text-sm text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {message}
        </p>
      ))}
    </>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

export function EmptyState({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  )
}

/**
 * Puts the focus in the first field of a row just added: `mark(index)` before the update, and the first field of each
 * row takes `ref(index)`.
 */
export function useNewRow() {
  const pending = useRef<number | null>(null)
  return {
    mark: (index: number) => {
      pending.current = index
    },
    ref: (index: number) => (element: HTMLElement | null) => {
      if (element && pending.current === index) {
        pending.current = null
        element.focus()
      }
    }
  }
}
