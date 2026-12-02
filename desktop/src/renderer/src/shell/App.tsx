import { useEffect, useMemo, useRef, useState } from 'react'
import { FileOutput, PanelRight, Settings } from 'lucide-react'
import { COMMAND_SET } from '@/command-set'
import { DocumentShell, type ShellApi } from '@/components/document-shell'
import { CommentsDialog } from '@/features/files/CommentsDialog'
import { NewPage } from '@/features/files/NewPage'
import { fileNameToSuggest, openFile, saveFile, showNew } from '@/features/files/open'
import { sampleFor } from '@/features/files/samples'
import { GenerateDialog, type Preset } from '@/features/generate/GenerateDialog'
import { countItems } from '@shared/spec/check'
import { emptyDraft } from '@shared/spec/draft'
import { fromYaml } from '@shared/spec/fromYaml'
import { toYaml } from '@shared/spec/toYaml'
import { errorsOf, ErrorsProvider, focusFirstError, useShownCount } from '@/features/spec/errors'
import { OptionsPage } from '@/features/options/OptionsPage'
import { SpecForm } from '@/features/spec/SpecForm'
import { specStore, useSpec } from '@/features/spec/store'
import { YamlPane } from '@/features/yaml/YamlPane'
import { useStrings } from '@/i18n'
import type { CommandHandlers } from '@/lib/commands'
import { documentStore } from '@/lib/document-state'
import { sampleFromQuery, setSampleDocument } from '@/lib/host'
import { localizeCommands, localizeWindow } from '@/lib/localize'
import { WINDOW_SPEC } from '@shared/window-spec'

const query = new URLSearchParams(window.location.search)
const dialog = query.get('dialog')
const invalid = query.get('state') === 'invalid'
// The status bar's items are named by the window spec; the text of each comes from the strings.
const [itemsName, errorsName] = WINDOW_SPEC.statusBar.left

// A plain browser's open and the kit's `?doc=sample` both read this document, so it is set before the first render.
setSampleDocument(sampleFor(query))
// The pane shows the file the form writes from the start.
showNew()

function presetOf(): Preset | undefined {
  if (dialog === 'generated') return 'generated'
  return dialog === 'generate' && query.get('state') === 'empty-choice' ? 'empty-choice' : undefined
}

/** The frame of the window: the document window of the kit around the form, with the YAML pane at its right. */
export function App() {
  const strings = useStrings()
  const windowSpec = useMemo(() => localizeWindow(WINDOW_SPEC, strings), [strings])
  const commands = useMemo(() => localizeCommands(COMMAND_SET, strings), [strings])
  const shell = useRef<ShellApi | null>(null)
  const { draft, undoDepth, redoDepth } = useSpec()
  const shown = useShownCount()
  // The dialog mounts once the capture's sample is in the form, since a preset reads the draft when it starts.
  const [ready, setReady] = useState(() => sampleFromQuery() === null)
  const [generating, setGenerating] = useState(dialog === 'generate' || dialog === 'generated')
  const [comments, setComments] = useState<{ proceed: () => void } | null>(dialog === 'comments' ? { proceed: () => {} } : null)

  // The kit's own `?doc=sample` effect runs first, since a child's effects run before its parent's; this one replaces what it loaded.
  useEffect(() => {
    const sample = sampleFromQuery()
    if (!sample) return
    setReady(true)
    const read = fromYaml(sample.content)
    if (!read.ok) return
    specStore.replace(emptyDraft(), { showAll: false })
    specStore.update(read.draft)
    const text = toYaml(read.draft)
    documentStore.load(sample.name, sample.path, text)
    documentStore.setHistory(1, 0)
    documentStore.setSelection(text.length)
    if (invalid) specStore.revealAll()
  }, [])

  const handlers = (api: ShellApi): CommandHandlers => {
    shell.current = api
    return {
      new: { run: () => api.guard(() => showNew()) },
      open: { run: () => api.guard(() => openFile({ fail: api.fail, strings, askComments: (proceed) => setComments({ proceed }) })) },
      save: { run: () => saveFile(false, { ...api, strings }) },
      'save-as': { run: () => saveFile(true, { ...api, strings }) },
      undo: { enabled: undoDepth > 0, run: () => specStore.undo() },
      redo: { enabled: redoDepth > 0, run: () => specStore.redo() },
      'app-01': {
        run: () => {
          specStore.revealAll()
          const errors = errorsOf(specStore.get().draft)
          if (errors.length > 0) {
            focusFirstError()
            api.notify(strings.errorsFound(errors.length))
          } else {
            setGenerating(true)
          }
        }
      },
      'app-02': { checked: api.paneOpen('right'), run: () => api.togglePane('right') }
    }
  }

  const choose = (next: typeof draft) =>
    shell.current?.guard(() => {
      showNew(next)
      shell.current?.showDocument()
    })

  return (
    <>
      <DocumentShell
        spec={windowSpec}
        commands={commands}
        extension=".yaml"
        saveName={() => fileNameToSuggest(strings.untitled)}
        icons={{ 'app-01': FileOutput, 'app-02': PanelRight, 'app-03': Settings }}
        groupIcons={{ [strings.words.生成]: FileOutput, [strings.words.表示]: PanelRight }}
        appHandlers={handlers}
        panes={{ right: { id: 'yaml', node: <YamlPane /> } }}
        pages={{ new: () => <NewPage onChoose={choose} />, 'app-03': () => <OptionsPage /> }}
        status={{ [itemsName]: strings.itemCount(countItems(draft)), [errorsName]: strings.errorCount(shown) }}
      >
        <ErrorsProvider>
          <SpecForm />
        </ErrorsProvider>
      </DocumentShell>
      {ready && (
        <GenerateDialog
          open={generating}
          preset={presetOf()}
          onClose={() => setGenerating(false)}
          onFail={(message) => shell.current?.fail(message, 'app-01')}
        />
      )}
      <CommentsDialog
        open={comments !== null}
        onOpen={() => {
          comments?.proceed()
          setComments(null)
        }}
        onCancel={() => setComments(null)}
      />
    </>
  )
}
