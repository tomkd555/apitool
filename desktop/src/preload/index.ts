import { contextBridge, ipcRenderer } from 'electron'
import type { Api, IpcChannel, IpcChannels } from '../shared/api'
import './document-api'

function invoke<C extends IpcChannel>(channel: C, ...args: IpcChannels[C]['args']): Promise<IpcChannels[C]['result']> {
  return ipcRenderer.invoke(channel, ...args)
}

// One function per channel: the renderer never receives ipcRenderer itself.
const api: Api = {
  pickOutputFolder: () => invoke('generate:pick-folder'),
  generate: (request) => invoke('generate:run', request),
  cancelGeneration: () => invoke('generate:cancel'),
  openOutputFolder: (path) => invoke('generate:open-folder', path),
  getSettings: () => invoke('settings:get'),
  setLanguage: (language) => invoke('settings:set-language', language)
}

contextBridge.exposeInMainWorld('api', api)
