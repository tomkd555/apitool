import { Button } from '@/components/ui/button'
import { useStrings } from '@/i18n'
import { emptyDraft, type SpecDraft } from '../../../../shared/spec/draft'
import { fromYaml } from '../../../../shared/spec/fromYaml'
import { USERS_CREATE_TEXT } from './samples'

/** The page of the New item: a blank spec, or the example of the README. */
export function NewPage({ onChoose }: { onChoose: (draft: SpecDraft) => void }) {
  const strings = useStrings()
  const example = () => {
    const read = fromYaml(USERS_CREATE_TEXT)
    if (read.ok) onChoose(read.draft)
  }
  return (
    <div className="mt-4 flex flex-col items-start gap-2">
      <Button type="button" variant="outline" onClick={() => onChoose(emptyDraft())}>
        {strings.files.blankSpec}
      </Button>
      <Button type="button" variant="outline" onClick={example}>
        {strings.files.usersCreateExample}
      </Button>
    </div>
  )
}
