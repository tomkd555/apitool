// The prompt on closing a changed document, and before New and Open: the profile's sentence and its three buttons,
// Save the default, Don't Save, Cancel (references/desktop.md, Save prompt). The application draws it as a modal dialog.
// `ErrorNotice` is the dialog of a failure the reader must act on, such as a save that failed.
import { useEffect } from "react"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useLanguage, useStrings } from "@/i18n"
import type { Message } from "@/lib/message"

const ACCELERATORS = { save: "S", discard: "N" }

// A dialog in the window keeps its width and its one row of buttons at every window width: shadcn's `sm:` classes
// (640px) would give a window of 500px a 320px dialog with the buttons stacked in reverse.
const DIALOG_WIDTH =
  "w-[min(28rem,calc(100vw-2rem))] max-w-[min(28rem,calc(100vw-2rem))] sm:max-w-[min(28rem,calc(100vw-2rem))] data-[size=default]:max-w-[min(28rem,calc(100vw-2rem))] data-[size=default]:sm:max-w-[min(28rem,calc(100vw-2rem))]"
const DIALOG_HEADER = "place-items-start text-left"
const DIALOG_FOOTER = "flex-row justify-end"

export function SavePrompt({
  open,
  sentence,
  buttons,
  onSave,
  onDiscard,
  onCancel,
}: {
  open: boolean
  /** `confirm.close_sentence` of the Conventions section. */
  sentence: string
  /** `confirm.close_buttons`: save, do not save, cancel. */
  buttons: string[]
  onSave: () => void
  onDiscard: () => void
  onCancel: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return
      const key = event.key.toUpperCase()
      if (key === ACCELERATORS.save) onSave()
      else if (key === ACCELERATORS.discard) onDiscard()
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onSave, onDiscard])
  const [save, discard, cancel] = buttons
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent data-confirm="close" className={DIALOG_WIDTH}>
        <AlertDialogHeader className={DIALOG_HEADER}>
          <AlertDialogTitle className="text-base font-normal">{sentence}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter className={DIALOG_FOOTER}>
          <Button type="button" autoFocus className="h-8" aria-keyshortcuts="Alt+S" onClick={onSave}>
            {save}
            <kbd className="font-sans text-xs">Alt+S</kbd>
          </Button>
          <Button type="button" variant="outline" className="h-8" aria-keyshortcuts="Alt+N" onClick={onDiscard}>
            {discard}
            <kbd className="font-sans text-xs">Alt+N</kbd>
          </Button>
          <Button type="button" variant="outline" className="h-8" onClick={onCancel}>
            {cancel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function ErrorNotice({
  message,
  operation,
  title,
  onClose,
}: {
  message: Message | null
  /** The command id of the operation that failed; the title comes from `failureTitles` of the strings. */
  operation?: string
  /** The dialog's title; else the one `failureTitles` gives `operation`, else the strings' `error`. */
  title?: string
  onClose: () => void
}) {
  const strings = useStrings()
  const language = useLanguage()
  const titles: Record<string, string> = strings.failureTitles
  // A part that arrives in English carries `lang` where the window shows another language, so that a screen reader reads it in English.
  const text =
    typeof message === "string" || message === null
      ? message
      : message.map((part, index) =>
          part.english && language !== "en" ? (
            <span key={index} lang="en">
              {part.text}
            </span>
          ) : (
            part.text
          )
        )
  return (
    <AlertDialog open={message !== null} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent className={DIALOG_WIDTH}>
        <AlertDialogHeader className={DIALOG_HEADER}>
          <AlertDialogTitle className="text-base">{title ?? titles[operation ?? ""] ?? strings.error}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line">{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className={DIALOG_FOOTER}>
          <Button type="button" className="h-8" onClick={onClose}>
            {strings.close}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
