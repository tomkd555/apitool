import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useStrings } from '@/i18n'

// The width and the row of buttons the kit's dialogs keep at every window width (references/desktop.md, Save prompt).
const WIDTH =
  'w-[min(28rem,calc(100vw-2rem))] max-w-[min(28rem,calc(100vw-2rem))] sm:max-w-[min(28rem,calc(100vw-2rem))] data-[size=default]:max-w-[min(28rem,calc(100vw-2rem))] data-[size=default]:sm:max-w-[min(28rem,calc(100vw-2rem))]'

/** The question before a file with comments opens, since the form writes the YAML anew. */
export function CommentsDialog({ open, onOpen, onCancel }: { open: boolean; onOpen: () => void; onCancel: () => void }) {
  const strings = useStrings()
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent className={WIDTH}>
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogDescription className="text-base text-foreground">{strings.files.commentsRemoved}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-row justify-end">
          <Button type="button" autoFocus className="h-8" onClick={onOpen}>
            {strings.files.open}
          </Button>
          <Button type="button" variant="outline" className="h-8" onClick={onCancel}>
            {strings.cancel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
