import type { Api } from '../shared/api'

declare global {
  interface Window {
    /** Present in the Electron window; absent in a plain browser. */
    api?: Api
  }
}

export {}
