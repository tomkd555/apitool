import { app } from 'electron'
import { join } from 'node:path'
import { WINDOW_SPEC } from '../shared/window-spec'
import { runDocumentApp } from './document-window'
import { currentLanguage, registerIpc } from './ipc'
import { createSettingsStore, type SettingsStore } from './settings/settingsStore'

// The same id as `appId` in electron-builder.yml: Windows groups the app's windows and notifications by it.
const APP_ID = 'jp.tomkd.apitool-desktop'

// Created on first use: the user-data folder is known once the app is ready.
let store: SettingsStore | undefined
const getStore = (): SettingsStore => (store ??= createSettingsStore(join(app.getPath('userData'), 'settings.json')))

runDocumentApp({
  spec: WINDOW_SPEC,
  appId: APP_ID,
  preload: join(__dirname, '../preload/index.js'),
  rendererDir: join(__dirname, '../renderer'),
  rendererUrl: app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL,
  language: () => currentLanguage(getStore()),
  filters: (strings) => [
    { name: 'YAML', extensions: ['yaml', 'yml'] },
    { name: strings.allFiles, extensions: ['*'] }
  ]
})

app
  .whenReady()
  .then(() => registerIpc(getStore()))
  .catch((error: unknown) => {
    console.error('main: startup failed:', error)
    app.quit()
  })
