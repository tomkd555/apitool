/**
 * The IPC contract between the renderer and the main process for the application's own operations.
 *
 * Every channel the renderer can invoke is listed in `IpcChannels` with its arguments and result.
 * The preload exposes one function per channel as `window.api`. The document operations (open, save,
 * the close flow) are the kit's and live in `document-api.ts`.
 */

export const LANGS = ['typescript', 'python', 'java'] as const
export type Lang = (typeof LANGS)[number]

/** What one run of the generation writes. */
export interface GenerateRequest {
  /** The spec as YAML text. */
  yaml: string
  /** openapi.yaml and api-spec.md, written to `<outDir>/docs`. */
  documents: boolean
  /** The validation code of each language in `langs`, written to `<outDir>/<lang>`. */
  validators: boolean
  /** The test code and the test patterns of each language in `langs`, written to `<outDir>/<lang>`. */
  tests: boolean
  langs: Lang[]
  /** A folder that `pickOutputFolder` returned in this run of the app. */
  outDir: string
}

/**
 * An expected failure travels as a value. `messages` holds the messages apitool reports
 * for the spec, one per finding; it is empty for the other codes.
 *
 * - `request`: the request names nothing to write, or a folder the app did not hand out
 * - `spec`: apitool refused the spec
 * - `write`: a file could not be written
 * - `cancelled`: the reader cancelled the run; the files written until then stay
 */
export type GenerateFailure = { ok: false; code: 'request' | 'spec' | 'write' | 'cancelled'; messages: string[] }
export type GenerateResult = { ok: true; files: string[] } | GenerateFailure

export const LANGUAGE_SETTINGS = ['system', 'ja', 'en'] as const
/** The reader's choice of display language; `system` follows the operating system. */
export type LanguageSetting = (typeof LANGUAGE_SETTINGS)[number]

export interface Settings {
  language: LanguageSetting
  /** The locale of the operating system's interface, such as `ja` or `en-US`. */
  systemLocale: string
}

export interface IpcChannels {
  /** Asks for the output folder; null when the reader cancels. */
  'generate:pick-folder': { args: []; result: string | null }
  'generate:run': { args: [request: GenerateRequest]; result: GenerateResult }
  /** Stops the run in progress; false when none is running. */
  'generate:cancel': { args: []; result: boolean }
  /** Shows a folder that `generate:pick-folder` returned in the file manager; false for any other path. */
  'generate:open-folder': { args: [path: string]; result: boolean }
  'settings:get': { args: []; result: Settings }
  /** Stores the display language; false when the value is none of `LANGUAGE_SETTINGS` or the file could not be written. */
  'settings:set-language': { args: [language: LanguageSetting]; result: boolean }
}

export type IpcChannel = keyof IpcChannels

export interface Api {
  pickOutputFolder(): Promise<string | null>
  generate(request: GenerateRequest): Promise<GenerateResult>
  cancelGeneration(): Promise<boolean>
  openOutputFolder(path: string): Promise<boolean>
  getSettings(): Promise<Settings>
  setLanguage(language: LanguageSetting): Promise<boolean>
}
