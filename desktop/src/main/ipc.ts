import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { LANGUAGE_SETTINGS, type IpcChannel, type IpcChannels, type LanguageSetting } from '../shared/api'
import { resolveLanguage, type Language } from '../shared/language'
import { isAppUrl } from './document-window'
import { readRequest } from './generate/generate'
import { cancelGeneration, runGeneration } from './generate-process'
import type { SettingsStore } from './settings/settingsStore'

// Arguments come from the renderer: each handler receives them as `unknown` and checks them itself.
type UnknownArgs<T extends unknown[]> = { [K in keyof T]: unknown }
type Handler<C extends IpcChannel> = (
  ...args: UnknownArgs<IpcChannels[C]['args']>
) => IpcChannels[C]['result'] | Promise<IpcChannels[C]['result']>
type Handlers = { [C in IpcChannel]: Handler<C> }

/** The language the window shows now: the stored setting resolved against the system locale. */
export function currentLanguage(store: SettingsStore): Language {
  return resolveLanguage(store.load().language, app.getLocale())
}

/** Registers one handler per channel of `IpcChannels`. A call from any frame except the app's own page is refused. */
export function registerIpc(store: SettingsStore): void {
  // The folders the reader chose in the folder dialog: the generation writes into these alone.
  const outputFolders = new Set<string>()

  const handlers: Handlers = {
    'generate:pick-folder': async () => {
      const parent = BrowserWindow.getFocusedWindow()
      const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
      const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      const folder = picked.canceled ? undefined : picked.filePaths[0]
      if (folder === undefined) return null
      outputFolders.add(folder)
      return folder
    },
    'generate:run': (raw) => {
      const request = readRequest(raw, (path) => outputFolders.has(path))
      if (request === null) return { ok: false, code: 'request', messages: [] }
      return runGeneration(request, app.getPath('temp'))
    },
    'generate:cancel': () => cancelGeneration(),
    'generate:open-folder': async (path) => {
      if (typeof path !== 'string' || !outputFolders.has(path)) return false
      return (await shell.openPath(path)) === ''
    },
    'settings:get': () => ({ language: store.load().language, systemLocale: app.getLocale() }),
    'settings:set-language': (language) => {
      if (typeof language !== 'string' || !(LANGUAGE_SETTINGS as readonly string[]).includes(language)) return false
      return store.setLanguage(language as LanguageSetting)
    }
  }

  for (const channel of Object.keys(handlers) as IpcChannel[]) {
    const handler = handlers[channel] as (...args: unknown[]) => unknown
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const origin = event.senderFrame?.origin
      if (origin === undefined || !isAppUrl(origin)) {
        throw new Error(`ipc: sender refused: ${channel}`)
      }
      return handler(...args)
    })
  }
}
