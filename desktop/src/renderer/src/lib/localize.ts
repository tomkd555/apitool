// The window spec and the command set in the language of the window: the words come from `strings.words`, looked up by the word the brief records.
import type { WindowSpec } from '../../../shared/window-types'
import type { Strings } from '../i18n/ja'
import type { CommandSpec } from './commands'

function wordOf(strings: Strings, text: string): string {
  return Object.hasOwn(strings.words, text) ? (strings.words as Record<string, string>)[text] : text
}

/** The command set with each tab, group, label and condition of `enabledWhen` in the language of `strings`. */
export function localizeCommands(commands: CommandSpec[], strings: Strings): CommandSpec[] {
  return commands.map((command) => ({
    ...command,
    tab: wordOf(strings, command.tab),
    group: wordOf(strings, command.group),
    label: wordOf(strings, command.label),
    enabledWhen: command.enabledWhen === 'always' ? command.enabledWhen : wordOf(strings, command.enabledWhen)
  }))
}

/** The window spec with its tab names, collapse order, status bar items and save prompt in the language of `strings`. */
export function localizeWindow(spec: WindowSpec, strings: Strings): WindowSpec {
  const { sentence, save, discard, cancel } = strings.savePrompt
  return {
    ...spec,
    tabs: spec.tabs.map((tab) => ({ ...tab, name: wordOf(strings, tab.name) })),
    collapse: spec.collapse.map((group) => wordOf(strings, group)),
    statusBar: { left: spec.statusBar.left, right: spec.statusBar.right.map((name) => wordOf(strings, name)) },
    closePrompt: { sentence, buttons: [save, discard, cancel] }
  }
}
