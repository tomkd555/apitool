import { useState } from 'react'
import { FormField } from '@/components/form-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { changeLanguage, useLanguageSetting, useStrings } from '@/i18n'
import { LANGUAGE_SETTINGS, type LanguageSetting } from '../../../../shared/api'

const isSetting = (value: string): value is LanguageSetting => (LANGUAGE_SETTINGS as readonly string[]).includes(value)

/** The page of the Options item: the display language, which takes effect at once and is kept for the next run. */
export function OptionsPage() {
  const strings = useStrings()
  const setting = useLanguageSetting()
  const [failed, setFailed] = useState(false)
  // The language names stay in their own language, as a language picker lists them.
  const items = [
    { value: 'system', label: strings.options.system },
    { value: 'ja', label: '日本語' },
    { value: 'en', label: 'English' }
  ]
  const choose = async (next: string | null) => {
    if (next === null || !isSetting(next)) return
    setFailed(!(await changeLanguage(next)))
  }
  return (
    <div className="mt-4 max-w-xs">
      <FormField label={strings.options.language} error={failed ? strings.options.saveFailed : undefined}>
        {(control) => (
          <div>
            <Select value={setting} onValueChange={(next) => void choose(next)} items={items}>
              <SelectTrigger
                id={control.id}
                aria-invalid={control['aria-invalid']}
                aria-describedby={control['aria-describedby']}
                className="w-full min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </FormField>
    </div>
  )
}
