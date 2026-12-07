import type { Api, GenerateRequest, GenerateResult, Lang } from '../../../../shared/api'
import type { Platform } from '../../../../shared/spec/draft'
import { fromYaml } from '../../../../shared/spec/fromYaml'
import type { Strings } from '../../i18n/ja'
import type { Message } from '../../lib/message'

/** The folder a plain browser's 参照 answers with. */
export const STAND_IN_FOLDER = 'C:/work/api'

/** What the reader chose in the 生成 dialog. */
export interface Choice {
  documents: boolean
  validators: boolean
  tests: boolean
  langs: Lang[]
  outDir: string
}

/** The message under each field of the dialog that has none chosen. */
export interface ChoiceMessages {
  products: string | null
  langs: string | null
  folder: string | null
}

/** The messages of the fields the reader left open; a language is needed while code is ticked. */
export function choiceMessages(choice: Choice, strings: Strings): ChoiceMessages {
  const code = choice.validators || choice.tests
  return {
    products: choice.documents || code ? null : strings.generate.noProduct,
    langs: code && choice.langs.length === 0 ? strings.generate.noLanguage : null,
    folder: choice.outDir === '' ? strings.generate.noFolder : null
  }
}

export function hasMessages(messages: ChoiceMessages): boolean {
  return messages.products !== null || messages.langs !== null || messages.folder !== null
}

/** The text of the error dialog for a failed run: apitool's messages for the spec and the write, a sentence of the window's language for the request. */
export function failureText(failure: Exclude<GenerateResult, { ok: true }>, strings: Strings): string {
  return failure.code === 'request' ? strings.generate.badRequest : failure.messages.join('\n')
}

/** The message of the error dialog for a failed run: apitool's messages arrive in English and are marked as such. */
export function failureMessage(failure: Exclude<GenerateResult, { ok: true }>, strings: Strings): Message {
  const text = failureText(failure, strings)
  return failure.code === 'request' ? text : [{ text, english: true }]
}

function className(endpoint: string): string {
  return endpoint
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

const PLATFORM_CLASS = { 'aws-lambda': 'AwsLambda', 'azure-functions': 'AzureFunctions', 'google-cloud-functions': 'GoogleCloudFunctions' } as const

/** The handler module of a platform in one language and the starter file after it, as the core names them. */
function handlerFiles(lang: Lang, platform: Platform, endpoint: string, root: string): string[] {
  if (lang === 'typescript') return [`${root}/typescript/${endpoint}.${platform}.ts`, `${root}/typescript/${endpoint}.${platform}.handler.ts`]
  if (lang === 'python') {
    const module = `${endpoint.replaceAll('.', '_')}_${platform.replaceAll('-', '_')}`
    return [`${root}/python/${module}.py`, `${root}/python/${module}_handler.py`]
  }
  const owner = `${className(endpoint)}${PLATFORM_CLASS[platform]}`
  return [`${root}/java/main/java/apitool/generated/${owner}.java`, `${root}/java/main/java/apitool/handlers/${owner}Handler.java`]
}

/** The handler test and the request case file in one language; the case file is shared by every platform. */
function handlerTestFiles(lang: Lang, platform: Platform, endpoint: string, root: string): string[] {
  if (lang === 'typescript') return [`${root}/typescript/${endpoint}.${platform}.test.ts`, `${root}/typescript/${endpoint}.requests.json`]
  if (lang === 'python') {
    return [`${root}/python/test_${endpoint.replaceAll('.', '_')}_${platform.replaceAll('-', '_')}.py`, `${root}/python/${endpoint}.requests.json`]
  }
  return [
    `${root}/java/test/java/apitool/generated/${className(endpoint)}${PLATFORM_CLASS[platform]}Test.java`,
    `${root}/java/test/resources/apitool/generated/${endpoint}.requests.json`
  ]
}

/** The paths the main process writes for `request`, in the order of its run: the documents, then each language's validator and test files. */
export function standInFiles(request: GenerateRequest): string[] {
  const read = fromYaml(request.yaml)
  const endpoint = read.ok ? read.draft.endpoint : ''
  const snake = endpoint.replaceAll('.', '_')
  const owner = `${className(endpoint)}Validator`
  const platform = read.ok ? read.draft.platform : undefined
  const root = request.outDir
  const files: string[] = []
  if (request.documents) files.push(`${root}/docs/openapi.yaml`, `${root}/docs/api-spec.md`)
  for (const lang of request.langs) {
    if (request.validators) {
      if (lang === 'typescript') files.push(`${root}/typescript/${endpoint}.validator.ts`)
      if (lang === 'python') files.push(`${root}/python/${snake}_validator.py`)
      if (lang === 'java') files.push(`${root}/java/main/java/apitool/generated/${owner}.java`)
      if (platform !== undefined) files.push(...handlerFiles(lang, platform, endpoint, root))
    }
    if (request.tests) {
      if (lang === 'typescript') files.push(`${root}/typescript/${endpoint}.validator.test.ts`, `${root}/typescript/${endpoint}.patterns.json`)
      if (lang === 'python') files.push(`${root}/python/test_${snake}_validator.py`, `${root}/python/${endpoint}.patterns.json`)
      if (lang === 'java') {
        files.push(`${root}/java/test/java/apitool/generated/${owner}Test.java`, `${root}/java/test/resources/apitool/generated/${endpoint}.patterns.json`)
      }
      if (platform !== undefined) files.push(...handlerTestFiles(lang, platform, endpoint, root))
    }
  }
  return files
}

const standIn: Api = {
  pickOutputFolder: async () => STAND_IN_FOLDER,
  generate: async (request) => ({ ok: true, files: standInFiles(request) }),
  cancelGeneration: async () => false,
  openOutputFolder: async () => true,
  getSettings: async () => ({ language: 'system', systemLocale: 'ja' }),
  setLanguage: async () => true
}

/** The preload script's API in the Electron window, else the stand-in that a plain browser (the review's captures) uses. */
export function getApi(): Api {
  return window.api ?? standIn
}
