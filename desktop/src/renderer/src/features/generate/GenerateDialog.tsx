// product-ui: ignore-file S16 a run writes at least one file, so the list of the result is never empty
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useStrings } from '@/i18n'
import { LANG_LABELS } from '@/lib/lang-labels'
import type { Message } from '@/lib/message'
import { LANGS, type Lang } from '../../../../shared/api'
import { toYaml } from '../../../../shared/spec/toYaml'
import { specStore } from '../spec/store'
import { choiceMessages, failureMessage, getApi, hasMessages, STAND_IN_FOLDER, type Choice } from './host'

// The width and the row of buttons the kit's dialogs keep at every window width (references/desktop.md, Save prompt).
const WIDTH =
  'w-[min(28rem,calc(100vw-2rem))] max-w-[min(28rem,calc(100vw-2rem))] sm:max-w-[min(28rem,calc(100vw-2rem))] max-h-[calc(100vh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]'
const FOOTER = 'flex-row justify-end'

const PRODUCTS = ['documents', 'validators', 'tests'] as const

/** `empty-choice` opens the form after Generate with nothing chosen, `generated` opens the result of a run; both are for the review's captures. */
export type Preset = 'empty-choice' | 'generated'

function Group({ legend, message, groupKey, children }: { legend: string; message: string | null; groupKey: string; children: ReactNode }) {
  return (
    <fieldset data-group={groupKey} aria-invalid={message !== null} className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">{children}</div>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </fieldset>
  )
}

/** The dialog of Generate: what to write, in which languages and where; then the files written. */
export function GenerateDialog({
  open,
  preset,
  onClose,
  onFail
}: {
  open: boolean
  preset?: Preset
  onClose: () => void
  /** Shows the text of a failed run in the window's error dialog. */
  onFail: (message: Message) => void
}) {
  const strings = useStrings()
  const empty = preset === 'empty-choice'
  const [choice, setChoice] = useState<Choice>({
    documents: !empty,
    validators: !empty,
    tests: !empty,
    langs: preset === 'generated' ? [...LANGS] : [],
    outDir: preset === 'generated' ? STAND_IN_FOLDER : ''
  })
  const [tried, setTried] = useState(empty)
  const [files, setFiles] = useState<string[] | null>(null)
  const [running, setRunning] = useState(false)
  const busy = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(open)

  const messages = choiceMessages(choice, strings)
  const shown = tried ? messages : { products: null, langs: null, folder: null }

  useEffect(() => {
    if (open && !wasOpen.current) {
      setFiles(null)
      setTried(false)
      const language = specStore.get().draft.language
      if (language !== undefined) setChoice((now) => (now.langs.length === 0 ? { ...now, langs: [language] } : now))
    }
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (preset !== 'generated') return
    void getApi()
      .generate({ yaml: toYaml(specStore.get().draft), ...choice })
      .then((result) => result.ok && setFiles(result.files))
    // The preset runs once, with the choice it started from.
  }, [preset])

  const focusFirstMessage = (next: typeof messages) => {
    const group = next.products !== null ? 'products' : next.langs !== null ? 'langs' : 'folder'
    requestAnimationFrame(() =>
      body.current?.querySelector<HTMLElement>(`[data-group="${group}"] [role="checkbox"], [data-group="${group}"] button`)?.focus()
    )
  }

  const run = async () => {
    if (busy.current) return
    setTried(true)
    if (hasMessages(messages)) {
      focusFirstMessage(messages)
      return
    }
    busy.current = true
    setRunning(true)
    try {
      const result = await getApi().generate({ yaml: toYaml(specStore.get().draft), ...choice })
      if (result.ok) {
        setFiles(result.files)
      } else if (result.code !== 'cancelled') {
        onClose()
        onFail(failureMessage(result, strings))
      }
    } catch (error) {
      onClose()
      onFail(error instanceof Error ? error.message : String(error))
    } finally {
      busy.current = false
      setRunning(false)
    }
  }

  // Closing the dialog while a run is in progress stops the run.
  const close = () => {
    if (busy.current) void getApi().cancelGeneration()
    onClose()
  }

  const pick = async () => {
    const folder = await getApi().pickOutputFolder()
    if (folder !== null) setChoice((now) => ({ ...now, outDir: folder }))
  }

  const toggleLang = (lang: Lang, checked: boolean) =>
    setChoice((now) => ({ ...now, langs: LANGS.filter((entry) => (entry === lang ? checked : now.langs.includes(entry))) }))

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={false} className={WIDTH}>
        {files === null ? (
          <>
            <DialogHeader>
              <DialogTitle>{strings.generate.title}</DialogTitle>
            </DialogHeader>
            <div ref={body} className="flex min-h-0 flex-col gap-4 overflow-auto">
              <Group legend={strings.generate.products} groupKey="products" message={shown.products}>
                {PRODUCTS.map((key) => (
                  <label key={key} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={choice[key]} onCheckedChange={(checked) => setChoice((now) => ({ ...now, [key]: checked }))} />
                    {strings.generate[key]}
                  </label>
                ))}
              </Group>
              <Group legend={strings.generate.languages} groupKey="langs" message={shown.langs}>
                {LANGS.map((lang) => (
                  <label key={lang} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={choice.langs.includes(lang)} onCheckedChange={(checked) => toggleLang(lang, checked)} />
                    {LANG_LABELS[lang]}
                  </label>
                ))}
              </Group>
              <div data-group="folder">
                <FormField label={strings.generate.outputFolder} error={shown.folder ?? undefined}>
                  {(control) => (
                    <div className="flex gap-2">
                      <Input
                        id={control.id}
                        aria-invalid={control['aria-invalid']}
                        aria-describedby={control['aria-describedby']}
                        readOnly
                        value={choice.outDir}
                        className="min-w-0 flex-1"
                      />
                      <Button type="button" variant="outline" onClick={() => void pick()}>
                        {strings.generate.browse}
                      </Button>
                    </div>
                  )}
                </FormField>
              </div>
            </div>
            <DialogFooter className={FOOTER}>
              <Button type="button" variant="outline" onClick={close}>
                {strings.cancel}
              </Button>
              <Button type="button" aria-disabled={running} onClick={() => void run()}>
                {strings.generate.button}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{strings.generate.done}</DialogTitle>
            </DialogHeader>
            <ul className="min-h-0 overflow-auto rounded-md border border-border p-2">
              {files.map((path) => (
                <li key={path} className="py-0.5 font-mono text-sm wrap-anywhere">
                  {path.split('/').map((part, index) => (
                    <Fragment key={index}>
                      {index > 0 && '/'}
                      {index > 0 && <wbr />}
                      {part}
                    </Fragment>
                  ))}
                </li>
              ))}
            </ul>
            <DialogFooter className={FOOTER}>
              <Button type="button" variant="outline" onClick={() => void getApi().openOutputFolder(choice.outDir)}>
                {strings.generate.openFolder}
              </Button>
              <Button type="button" autoFocus onClick={onClose}>
                {strings.close}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
