// What the commands of the document operations do (new, open, save, save as, export, close, print, zoom, and the
// edit commands undo, redo, cut, copy, paste, select all and delete), through the host (lib/host.ts) and the document
// store. An application adds the handlers of its own commands, and may replace any of these by naming the same id;
// find and replace are the application's.
import type { CommandHandlers } from "./commands"
import { documentStore, ZOOM_RANGE, type DocumentState } from "./document-state"
import { getHost } from "./host"
import type { Strings } from "../i18n/ja"
import { isFileFailure, type EditAction, type FileFailure } from "../../../shared/document-api"

export const ZOOM_PRESETS = [50, 75, 100, 150, 200]

/** The element the `zoom-fit` command fits into the document region; the application marks its page or canvas with it. */
export const DOCUMENT_PAGE = "[data-document-page]"

/**
 * The zoom, in whole percent within ZOOM_RANGE, at which the element marked `data-document-page` fits the document
 * region: the smaller of the width and height ratios, rounded down. The element's layout size (`offsetWidth` and
 * `offsetHeight`) is its size at 100%, so the application scales it with `transform`. 100 where no element carries the mark.
 */
export function fitZoom(): number {
  const page = document.querySelector<HTMLElement>(DOCUMENT_PAGE)
  const region = document.querySelector<HTMLElement>('[data-region="document"]')
  if (!page || !region || page.offsetWidth === 0 || page.offsetHeight === 0) return 100
  const style = getComputedStyle(region)
  const width = region.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const height = region.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
  const percent = Math.floor(Math.min(width / page.offsetWidth, height / page.offsetHeight) * 100)
  return Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, percent))
}

export type DocumentContext = {
  /** The file extension, with its dot, that a new file name takes (`.drawio`). */
  extension?: string
  /** Runs `next` at once when the document holds no unsaved changes; otherwise shows the save prompt first. */
  guard: (next: () => void | Promise<void>) => void
  /** Shows a failure the reader must act on, as a dialog; `id` is the command that failed, whose title the dialog takes from FAILURE_TITLES. */
  fail: (message: string, id?: string) => void
  /** Shows a result the reader need not act on (`Saved`) in the status bar. */
  notify: (text: string) => void
  /** Closes the window once the reader has answered the save prompt. */
  closeWindow: () => void
  /** The strings of the window's language. */
  strings: Strings
}

/** The dialog text of a refused read or write, in the window's language. */
export function fileFailureText(failure: FileFailure, operation: "read" | "write", strings: Strings): string {
  return operation === "read" ? strings.files.readFailed(failure.path, failure.failed) : strings.files.writeFailed(failure.path, failure.failed)
}

/** Marks the document as saved under `name` and `path`; a text that changed since `written` was taken stays unsaved. */
export function markSaved(name: string, path: string, written: string) {
  documentStore.saved(name, path)
  if (documentStore.get().content !== written) documentStore.touch()
}

export function suggestedName(name: string | null, extension: string, untitled: string): string {
  return name ?? `${untitled}${extension}`
}

/**
 * Saves to the document's path (asking for a file name where it has none); false when the reader cancels, and the failure when the file cannot be written.
 * `name` is the file name an unnamed document is offered, where the application suggests one.
 */
export async function saveDocument(extension: string | undefined, untitled: string, name?: string): Promise<boolean | FileFailure> {
  const doc = documentStore.get()
  const saved = await getHost().save(doc.path, doc.content, name ?? suggestedName(doc.name, extension ?? "", untitled))
  if (!saved) return false
  if (isFileFailure(saved)) return saved
  markSaved(saved.name, saved.path, doc.content)
  return true
}

export async function saveDocumentAs(extension: string | undefined, untitled: string): Promise<boolean | FileFailure> {
  const doc = documentStore.get()
  const saved = await getHost().saveAs(doc.content, suggestedName(doc.name, extension ?? "", untitled))
  if (!saved) return false
  if (isFileFailure(saved)) return saved
  markSaved(saved.name, saved.path, doc.content)
  return true
}

/** The handlers of the profile's document operations, for the state `doc`. */
export function documentHandlers(doc: DocumentState, context: DocumentContext): CommandHandlers {
  const attempt = async (id: string, job: () => Promise<unknown>) => {
    try {
      await job()
    } catch (error) {
      context.fail(error instanceof Error ? error.message : String(error), id)
    }
  }
  // A saved document shows the status text; a refused write shows its dialog.
  const saving = async (id: string, job: () => Promise<boolean | FileFailure>) => {
    const done = await job()
    if (isFileFailure(done)) context.fail(fileFailureText(done, "write", context.strings), id)
    else if (done) context.notify(context.strings.saved)
  }
  const edit = (id: string, action: EditAction) => () => attempt(id, () => getHost().edit(action))
  return {
    new: { run: () => context.guard(() => documentStore.reset()) },
    open: {
      run: () =>
        context.guard(() =>
          attempt("open", async () => {
            const opened = await getHost().open()
            if (isFileFailure(opened)) context.fail(fileFailureText(opened, "read", context.strings), "open")
            else if (opened) documentStore.load(opened.name, opened.path, opened.content)
          }),
        ),
    },
    save: { run: () => attempt("save", () => saving("save", () => saveDocument(context.extension, context.strings.untitled))) },
    "save-as": { run: () => attempt("save-as", () => saving("save-as", () => saveDocumentAs(context.extension, context.strings.untitled))) },
    export: {
      run: () =>
        attempt("export", async () => {
          const exported = await getHost().export(doc.content, suggestedName(doc.name, context.extension ?? "", context.strings.untitled))
          if (isFileFailure(exported)) context.fail(fileFailureText(exported, "write", context.strings), "export")
          else if (exported) context.notify(context.strings.exported)
        }),
    },
    close: { run: () => context.guard(context.closeWindow) },
    print: { run: () => window.print() },
    undo: { enabled: doc.undoDepth > 0, run: edit("undo", "undo") },
    redo: { enabled: doc.redoDepth > 0, run: edit("redo", "redo") },
    cut: { enabled: doc.selection > 0, run: edit("cut", "cut") },
    copy: { enabled: doc.selection > 0, run: edit("copy", "copy") },
    paste: { run: edit("paste", "paste") },
    "select-all": { run: edit("select-all", "selectAll") },
    delete: { enabled: doc.selection > 0, run: edit("delete", "delete") },
    zoom: { menu: ZOOM_PRESETS.map((percent) => ({ label: `${percent}%`, run: () => documentStore.setZoom(percent) })) },
    "zoom-fit": { run: () => documentStore.setZoom(fitZoom()) },
  }
}
