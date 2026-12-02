import { emptyDraft, type SpecDraft } from '../../../../shared/spec/draft'
import { fromYaml, type Problem } from '../../../../shared/spec/fromYaml'
import { toYaml } from '../../../../shared/spec/toYaml'
import type { Strings } from '../../i18n/ja'
import { isFileFailure } from '../../../../shared/document-api'
import { fileFailureText, markSaved } from '../../lib/document-commands'
import { documentStore } from '../../lib/document-state'
import { getHost } from '../../lib/host'
import type { Message, MessagePart } from '../../lib/message'
import { suggestedFileName } from '../spec/edits'
import { specStore } from '../spec/store'

/** One line of the dialog that names why a file stays closed, in parts: the place and its line in the window's language, then the reason as it arrives, in English. */
export function problemParts(problem: Problem, strings: Strings): MessagePart[] {
  const { location, line, message } = problem
  const reason = { text: message, english: true }
  if (line === undefined) return location === '' ? [reason] : [{ text: `${location}: ` }, reason]
  const lead = location === '' ? strings.files.problemLine(line, '') : strings.files.problemAtLine(location, line, '')
  return [{ text: lead }, reason]
}

/** The same line as plain text. */
export function problemLine(problem: Problem, strings: Strings): string {
  return problemParts(problem, strings)
    .map((part) => part.text)
    .join('')
}

/** The dialog's text for the problems of a file, one line each. */
export function problemMessage(problems: Problem[], strings: Strings): Message {
  return problems.flatMap((problem, index) => [...(index > 0 ? [{ text: '\n' }] : []), ...problemParts(problem, strings)])
}

/** A new unnamed document that holds `draft`: its text is what the pane shows, and it has no unsaved change. */
export function showNew(draft: SpecDraft = emptyDraft()): void {
  specStore.replace(draft, { showAll: false })
  documentStore.create(toYaml(draft))
}

/** A document read from a file: every error shows, and the text is the file as the form writes it. */
export function showOpened(name: string, path: string, draft: SpecDraft): void {
  specStore.replace(draft, { showAll: true })
  documentStore.load(name, path, toYaml(draft))
}

export interface OpenContext {
  fail: (message: Message, operation: string) => void
  strings: Strings
  /** Asks whether to open a file whose comments the form drops; `proceed` opens it. */
  askComments: (proceed: () => void) => void
}

/** Asks for a file, reads it into the form and shows it; a file the form cannot hold stays closed, with one line per problem. */
export async function openFile(context: OpenContext): Promise<void> {
  try {
    const opened = await getHost().open()
    if (!opened) return
    if (isFileFailure(opened)) {
      context.fail(fileFailureText(opened, 'read', context.strings), 'open')
      return
    }
    const read = fromYaml(opened.content)
    if (!read.ok) {
      context.fail(problemMessage(read.problems, context.strings), 'open')
      return
    }
    const show = () => showOpened(opened.name, opened.path, read.draft)
    if (read.comments) context.askComments(show)
    else show()
  } catch (error) {
    context.fail(error instanceof Error ? error.message : String(error), 'open')
  }
}

export interface SaveContext {
  fail: (message: string, operation: string) => void
  notify: (text: string) => void
  strings: Strings
}

/** The file name a save offers: `<endpoint>.yaml` for an unnamed document, else its own name, else the untitled name. */
export function fileNameToSuggest(untitled: string): string {
  const doc = documentStore.get()
  return suggestedFileName(specStore.get().draft.endpoint, doc.name) ?? doc.name ?? `${untitled}.yaml`
}

/** Saves the document, to its own path or, with `saveAs`, to a path the reader names; an unnamed document is offered `<endpoint>.yaml`. */
export async function saveFile(saveAs: boolean, context: SaveContext): Promise<void> {
  try {
    const doc = documentStore.get()
    const name = fileNameToSuggest(context.strings.untitled)
    const saved = saveAs ? await getHost().saveAs(doc.content, name) : await getHost().save(doc.path, doc.content, name)
    if (!saved) return
    if (isFileFailure(saved)) {
      context.fail(fileFailureText(saved, 'write', context.strings), saveAs ? 'save-as' : 'save')
      return
    }
    markSaved(saved.name, saved.path, doc.content)
    context.notify(context.strings.saved)
  } catch (error) {
    context.fail(error instanceof Error ? error.message : String(error), saveAs ? 'save-as' : 'save')
  }
}
