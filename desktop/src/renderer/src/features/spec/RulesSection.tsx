import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { useStrings } from '@/i18n'
import { emptyResponse, type RuleDraft, type SpecDraft, type WhenDraft } from '../../../../shared/spec/draft'
import { checklistNames, itemSchemaOf, itemTitleOf, newRule, toggleName, whenItemNames, whenKind } from './edits'
import { ActionButton, BlockErrors, CheckField, EmptyText, RemoveButton, SelectField, Section, TextField, useNewRow, type Change } from './fields'
import { ResponseEditor } from './ResponseEditor'

const ROW = 'flex flex-wrap items-start gap-2'
/** The button of a row sits beside the fields, under the height of their labels. */
const BESIDE = 'pt-6.5'
const BOOLEAN_OPTIONS = [
  { value: 'true', label: 'true' },
  { value: 'false', label: 'false' }
]

/** An item as a choice: its logical name with the physical name after it, or the physical name alone. */
function itemLabel(draft: SpecDraft, name: string): string {
  const title = itemTitleOf(draft, name)
  return title === '' ? name : `${title} (${name})`
}

/** The checkboxes over the optional items, and each name the list already holds. */
function Checklist({
  legend,
  names,
  held,
  draft,
  onChange,
  location
}: {
  legend: string
  names: string[]
  held: string[]
  draft: SpecDraft
  onChange: (next: string[]) => void
  location: string
}) {
  const { form } = useStrings()
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        {legend}
      </p>
      <BlockErrors location={location} />
      {names.length === 0 ? (
        <EmptyText>{form.noOptionalItems}</EmptyText>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {names.map((name) => (
            <label key={name} className="flex items-center gap-2 text-sm">
              <Checkbox checked={held.includes(name)} onCheckedChange={(checked) => onChange(toggleName(held, name, checked))} />
              {itemLabel(draft, name)}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function WhenRow({
  row,
  draft,
  location,
  onChange,
  onRemove,
  firstField
}: {
  row: WhenDraft
  draft: SpecDraft
  location: string
  onChange: Change<WhenDraft>
  onRemove: () => void
  firstField: (element: HTMLElement | null) => void
}) {
  const { form } = useStrings()
  const schema = itemSchemaOf(draft, row.item)
  const type = schema?.type ?? ''
  const at = `${location}.${row.item}`
  const names = whenItemNames(draft, row.item, row.kind === 'present').map((name) => ({ value: name, label: itemLabel(draft, name) }))
  const present = row.kind === 'present'
  const members = !present && schema?.type === 'string' ? schema.enum : []
  const setValue = (value: string, key?: string) => onChange({ ...row, value, kind: whenKind(type, value) }, key)
  return (
    <div className={ROW}>
      <SelectField
        label={form.whenItem}
        value={row.item}
        options={names}
        location={`${at}#item`}
        onChange={(item) => {
          const next = itemSchemaOf(draft, item)
          onChange(present ? { ...row, item } : { item, value: '', kind: whenKind(next?.type ?? '', '') })
        }}
        triggerRef={firstField}
        className="min-w-36 max-w-xs flex-1"
      />
      {present || type === 'boolean' ? (
        <SelectField
          label={form.whenValue}
          value={row.value}
          options={BOOLEAN_OPTIONS}
          location={at}
          onChange={(value) => setValue(value)}
          className="min-w-36 max-w-xs flex-1"
        />
      ) : members.length > 0 ? (
        <SelectField
          label={form.whenValue}
          value={row.value}
          options={(members.includes(row.value) || row.value === '' ? members : [...members, row.value]).map((member) => ({
            value: member,
            label: member
          }))}
          location={at}
          onChange={(value) => setValue(value)}
          className="min-w-36 max-w-xs flex-1"
        />
      ) : (
        <TextField
          label={form.whenValue}
          value={row.value}
          location={at}
          coalesceKey={`${location}[${row.item}]`}
          onChange={(value, key) => setValue(value, key)}
          className="min-w-36 max-w-xs flex-1"
        />
      )}
      <div className={BESIDE}>
        <CheckField
          label="present"
          checked={present}
          location={`${at}#present`}
          onChange={(checked) => onChange(checked ? { ...row, value: 'true', kind: 'present' } : { ...row, value: '', kind: whenKind(type, '') })}
        />
      </div>
      <div className={BESIDE}>
        <RemoveButton name={row.item === '' ? form.whenItem : row.item} onClick={onRemove} />
      </div>
    </div>
  )
}

function RuleBlock({
  rule,
  index,
  draft,
  onChange,
  onRemove,
  firstField
}: {
  rule: RuleDraft
  index: number
  draft: SpecDraft
  onChange: Change<RuleDraft>
  onRemove: () => void
  firstField: (element: HTMLElement | null) => void
}) {
  const at = `rules[${index}]`
  const { form } = useStrings()
  const whenId = useId()
  const responseId = useId()
  const whenRow = useNewRow()
  const setWhen = (when: WhenDraft[], key?: string) => onChange({ ...rule, when }, key)
  return (
    <li className="flex flex-col gap-4 py-6 first:pt-0 last:pb-0">
      <div className={ROW}>
        <TextField
          label="id"
          value={rule.id}
          location={`${at}.id`}
          onChange={(id, key) => onChange({ ...rule, id }, key)}
          className="min-w-36 max-w-md flex-1"
          inputRef={firstField}
        />
        <div className={BESIDE}>
          <RemoveButton name={rule.id === '' ? 'id' : rule.id} onClick={onRemove} />
        </div>
      </div>
      <BlockErrors location={at} />
      <div role="group" aria-labelledby={whenId} className="flex flex-col gap-2">
        <p id={whenId} className="text-sm font-medium">
          {form.when}
        </p>
        <BlockErrors location={`${at}.when`} />
        {rule.when.map((row, position) => (
          <WhenRow
            key={position}
            row={row}
            draft={draft}
            location={`${at}.when`}
            onChange={(next, key) => setWhen(rule.when.map((entry, i) => (i === position ? next : entry)), key)}
            onRemove={() => setWhen(rule.when.filter((_, i) => i !== position))}
            firstField={whenRow.ref(position)}
          />
        ))}
        <ActionButton
          onClick={() => {
            whenRow.mark(rule.when.length)
            setWhen([...rule.when, { item: '', value: '', kind: 'string' }])
          }}
        >
          {form.addRow}
        </ActionButton>
      </div>
      <Checklist
        legend={form.requireItems}
        names={checklistNames(draft, rule.require)}
        held={rule.require}
        draft={draft}
        onChange={(require) => onChange({ ...rule, require })}
        location={`${at}.require`}
      />
      <Checklist
        legend={form.forbidItems}
        names={checklistNames(draft, rule.forbid)}
        held={rule.forbid}
        draft={draft}
        onChange={(forbid) => onChange({ ...rule, forbid })}
        location={`${at}.forbid`}
      />
      <div className="flex flex-col gap-2">
        <p id={responseId} className="text-sm font-medium">
          {form.violationResponse}
        </p>
        {rule.response === null ? (
          <ActionButton onClick={() => onChange({ ...rule, response: emptyResponse() })}>{form.addResponse}</ActionButton>
        ) : (
          <>
            <ResponseEditor
              response={rule.response}
              location={`${at}.response`}
              onChange={(response, key) => onChange({ ...rule, response }, key)}
            />
            <ActionButton onClick={() => onChange({ ...rule, response: null })}>{form.removeResponse}</ActionButton>
          </>
        )}
      </div>
    </li>
  )
}

/** The group Rules: one block per rule. */
export function RulesSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const row = useNewRow()
  const setRules = (rules: RuleDraft[], key?: string) => onChange({ ...draft, rules }, key)
  const add = () => {
    row.mark(draft.rules.length)
    setRules([...draft.rules, newRule()])
  }
  return (
    <Section title={form.rules}>
      {draft.rules.length === 0 ? (
        <EmptyText>{form.noRules}</EmptyText>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {draft.rules.map((rule, index) => (
            <RuleBlock
              key={index}
              rule={rule}
              index={index}
              draft={draft}
              onChange={(next, key) => setRules(draft.rules.map((entry, i) => (i === index ? next : entry)), key)}
              onRemove={() => setRules(draft.rules.filter((_, i) => i !== index))}
              firstField={row.ref(index)}
            />
          ))}
        </ul>
      )}
      <ActionButton onClick={add}>{form.addRule}</ActionButton>
    </Section>
  )
}
