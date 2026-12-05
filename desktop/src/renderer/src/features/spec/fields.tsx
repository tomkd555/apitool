import { createContext, useId, useRef, type ReactNode, type Ref } from 'react'
import { FormField } from '@/components/form-field'
import { useLanguage, useStrings } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useBlockErrors, useFieldErrors } from './errors'
import { specStore } from './store'

/** A change of a draft part; `key` is the coalescing key of a text field. */
export type Change<T> = (next: T, key?: string) => void

export interface Option {
  value: string
  label: string
}

/** The options of a select whose labels are its values. */
export function optionsOf(values: readonly string[]): Option[] {
  return values.map((value) => ({ value, label: value }))
}

/** The names of the definitions of the open draft, which a `$ref` row chooses from. */
export const DefinitionNames = createContext<string[]>([])

/** Hides the label of a field whose column or group already names it; a screen reader still reads it. */
export const LABEL_HIDDEN = '[&>label]:sr-only'

/**
 * A field shows its errors once the reader has changed it and left it with a value in it. A field left empty shows
 * none until Generate runs: `changed` holds whether the reader changed the field since it took the focus.
 */
function settle(location: string, value: string, changed: { current: boolean }): void {
  const show = changed.current
  changed.current = false
  afterPress(() => {
    if (value === '') specStore.untouch(location)
    else if (show) specStore.touch(location)
  })
}

let pressed = false
window.addEventListener('pointerdown', () => void (pressed = true), true)
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => void (pressed = false), true)

/**
 * Runs `apply` now, or after the click of the press that is under way. A press on a button takes the focus from a
 * field, and an error text that appeared at once would move the button from under the pointer before its click.
 */
function afterPress(apply: () => void): void {
  if (!pressed) return apply()
  const controller = new AbortController()
  const release = (): void => {
    controller.abort()
    // The click follows the release in the same task.
    setTimeout(apply, 0)
  }
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, release, { signal: controller.signal })
}

/** A text field reports its location as the coalescing key, or `coalesceKey` where the location moves with the text. */
export function TextField({
  label,
  value,
  onChange,
  location,
  coalesceKey,
  hint,
  className,
  inputRef,
  inputMode
}: {
  label: string
  value: string
  onChange: (value: string, key: string) => void
  location: string
  coalesceKey?: string
  hint?: string
  className?: string
  inputRef?: Ref<HTMLInputElement>
  inputMode?: 'numeric' | 'decimal'
}) {
  const errors = useFieldErrors(location)
  const changed = useRef(false)
  return (
    <FormField label={label} hint={hint} error={errors.join(' ') || undefined} errorLang="en" className={className}>
      {(control) => (
        <Input
          id={control.id}
          aria-invalid={control['aria-invalid']}
          aria-describedby={control['aria-describedby']}
          ref={inputRef}
          value={value}
          inputMode={inputMode}
          onChange={(event) => {
            changed.current = true
            onChange(event.target.value, coalesceKey ?? location)
          }}
          onBlur={() => settle(location, value, changed)}
        />
      )}
    </FormField>
  )
}

/** A text field of several lines, for a text that holds line breaks. */
export function TextAreaField({
  label,
  value,
  onChange,
  location,
  className
}: {
  label: string
  value: string
  onChange: (value: string, key: string) => void
  location: string
  className?: string
}) {
  const errors = useFieldErrors(location)
  const changed = useRef(false)
  return (
    <FormField label={label} error={errors.join(' ') || undefined} errorLang="en" className={className}>
      {(control) => (
        <textarea
          id={control.id}
          aria-invalid={control['aria-invalid']}
          aria-describedby={control['aria-describedby']}
          rows={2}
          value={value}
          className="block w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
          onChange={(event) => {
            changed.current = true
            onChange(event.target.value, location)
          }}
          onBlur={() => settle(location, value, changed)}
        />
      )}
    </FormField>
  )
}

/** A text field of a value the form works out from other fields; it owns no error. */
export function DerivedField({
  label,
  value,
  onChange,
  className
}: {
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <FormField label={label} className={className}>
      {(control) => (
        <Input id={control.id} value={value} inputMode="numeric" onChange={(event) => onChange(event.target.value)} />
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
  const changed = useRef(false)
  const items = [{ value: null, label: strings.form.notSelected }, ...options]
  return (
    <FormField label={label} error={errors.join(' ') || undefined} errorLang="en" className={className}>
      {(control) => (
        // The select's hidden input is a sibling of the trigger; the wrapper keeps it out of the field's vertical spacing.
        <div>
          <Select
            value={value === '' ? null : value}
            onValueChange={(next) => {
              changed.current = true
              onChange(next ?? '')
            }}
            items={items}
          >
            <SelectTrigger
              id={control.id}
              aria-invalid={control['aria-invalid']}
              aria-describedby={control['aria-describedby']}
              ref={triggerRef}
              className="w-full min-w-0"
              onBlur={() => settle(location, value, changed)}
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

/** A checkbox with its label; `checked` null, a value the file leaves out, shows as the mixed state. */
export function CheckField({
  label,
  checked,
  onChange,
  location,
  className,
  labelClassName
}: {
  label: string
  checked: boolean | null
  onChange: (checked: boolean) => void
  location: string
  className?: string
  labelClassName?: string
}) {
  const errors = useFieldErrors(location)
  const language = useLanguage()
  const id = useId()
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label className="flex h-8 items-center gap-2 text-sm">
        <Checkbox
          checked={checked === true}
          indeterminate={checked === null}
          aria-invalid={errors.length > 0}
          aria-describedby={errors.length > 0 ? id : undefined}
          onCheckedChange={(next) => {
            onChange(next)
            specStore.touch(location)
          }}
        />
        <span className={labelClassName}>{label}</span>
      </label>
      {errors.length > 0 && (
        <p id={id} role="alert" lang={language !== 'en' ? 'en' : undefined} className="text-sm text-destructive">
          {errors.join(' ')}
        </p>
      )}
    </div>
  )
}

export function ActionButton({ children, onClick, className }: { children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <Button type="button" variant="outline" onClick={onClick} className={cn('self-start', className)}>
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

export function EmptyText({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>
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
