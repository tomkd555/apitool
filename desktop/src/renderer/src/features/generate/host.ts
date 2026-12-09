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

/** The entry file of each platform in Python, as the official samples name it. */
const PYTHON_ENTRY = { 'aws-lambda': 'lambda_function', 'azure-functions': 'function_app', 'google-cloud-functions': 'main' } as const

/** The entry class of each platform in Java, after the name of the endpoint. */
const JAVA_ENTRY = { 'aws-lambda': 'Handler', 'azure-functions': 'Function', 'google-cloud-functions': 'Function' } as const

/** The files that generate_stubs writes in one language, as the core names them: the validation file, and for a platform the entry file and the service file. */
function stubFiles(lang: Lang, platform: Platform | undefined, endpoint: string, root: string): string[] {
  const owner = className(endpoint)
  if (lang === 'typescript') {
    const files = [`${root}/typescript/${endpoint}.validator.ts`]
    return platform === undefined ? files : [...files, `${root}/typescript/${endpoint}.${platform}.ts`, `${root}/typescript/${endpoint}.${platform}.handler.ts`]
  }
  if (lang === 'python') {
    if (platform === undefined) return [`${root}/python/${endpoint.replaceAll('.', '_')}_validator.py`]
    const folder = `${root}/python/${endpoint}`
    return [`${folder}/validator.py`, `${folder}/${PYTHON_ENTRY[platform]}.py`, `${folder}/service.py`]
  }
  const files = [`${root}/java/main/java/apitool/generated/${owner}Validator.java`]
  if (platform === undefined) return files
  return [...files, `${root}/java/main/java/apitool/generated/${owner}${JAVA_ENTRY[platform]}.java`, `${root}/java/main/java/apitool/handlers/${owner}Service.java`]
}

/** The files that generate_tests writes in one language: the validator tests and the pattern file, and for a platform the entry tests and the request case file. */
function testFiles(lang: Lang, platform: Platform | undefined, endpoint: string, root: string): string[] {
  const owner = className(endpoint)
  if (lang === 'typescript') {
    const files = [`${root}/typescript/${endpoint}.validator.test.ts`, `${root}/typescript/${endpoint}.patterns.json`]
    return platform === undefined ? files : [...files, `${root}/typescript/${endpoint}.${platform}.test.ts`, `${root}/typescript/${endpoint}.requests.json`]
  }
  if (lang === 'python') {
    if (platform === undefined) return [`${root}/python/test_${endpoint.replaceAll('.', '_')}_validator.py`, `${root}/python/${endpoint}.patterns.json`]
    const folder = `${root}/python/${endpoint}`
    return [`${folder}/test_validator.py`, `${folder}/${endpoint}.patterns.json`, `${folder}/test_${PYTHON_ENTRY[platform]}.py`, `${folder}/${endpoint}.requests.json`]
  }
  const files = [`${root}/java/test/java/apitool/generated/${owner}ValidatorTest.java`, `${root}/java/test/resources/apitool/generated/${endpoint}.patterns.json`]
  if (platform === undefined) return files
  return [...files, `${root}/java/test/java/apitool/generated/${owner}${JAVA_ENTRY[platform]}Test.java`, `${root}/java/test/resources/apitool/generated/${endpoint}.requests.json`]
}

/** The paths the main process writes for `request`, in the order of its run: the documents, then each language's validator and test files. */
export function standInFiles(request: GenerateRequest): string[] {
  const read = fromYaml(request.yaml)
  const endpoint = read.ok ? read.draft.endpoint : ''
  const platform = read.ok ? read.draft.platform : undefined
  const root = request.outDir
  const files: string[] = []
  if (request.documents) files.push(`${root}/docs/openapi.yaml`, `${root}/docs/api-spec.md`)
  for (const lang of request.langs) {
    if (request.validators) files.push(...stubFiles(lang, platform, endpoint, root))
    if (request.tests) files.push(...testFiles(lang, platform, endpoint, root))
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
