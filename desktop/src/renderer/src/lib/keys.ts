/** The fields of a keydown event that tell a command key press from an IME confirmation. */
export interface KeyPress {
  key: string
  isComposing: boolean
  keyCode: number
}

/**
 * Whether the key press is an Enter that runs a command.
 *
 * The Enter that confirms an IME conversion also reports `key === 'Enter'`. It carries
 * `isComposing` or `keyCode` 229, and this function returns false for it.
 */
export function isCommandEnter(event: KeyPress): boolean {
  return event.key === 'Enter' && !event.isComposing && event.keyCode !== 229
}
