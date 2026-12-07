/// <reference lib="dom" />
/// <reference path="../../../../../src/preload/index.d.ts" />
import { describe, expect, it } from 'vitest'
import {
  choiceMessages,
  failureMessage,
  failureText,
  hasMessages,
  standInFiles,
  type Choice
} from '../../../../../src/renderer/src/features/generate/host'
import { en } from '../../../../../src/renderer/src/i18n/en'
import { ja } from '../../../../../src/renderer/src/i18n/ja'
import type { GenerateRequest } from '../../../../../src/shared/api'
import { emptyDraft } from '../../../../../src/shared/spec/draft'
import { toYaml } from '../../../../../src/shared/spec/toYaml'

const choice = (patch: Partial<Choice>): Choice => ({
  documents: true,
  validators: true,
  tests: true,
  langs: ['typescript'],
  outDir: 'C:/work/api',
  ...patch
})

const NO_PRODUCT = ja.generate.noProduct
const NO_LANG = ja.generate.noLanguage
const NO_FOLDER = ja.generate.noFolder

describe('choiceMessages', () => {
  it.each([
    { name: 'all_chosen', patch: {}, expected: { products: null, langs: null, folder: null } },
    {
      name: 'nothing_ticked_and_no_folder',
      patch: { documents: false, validators: false, tests: false, langs: [], outDir: '' },
      expected: { products: NO_PRODUCT, langs: null, folder: NO_FOLDER }
    },
    { name: 'code_without_language', patch: { langs: [] }, expected: { products: null, langs: NO_LANG, folder: null } },
    { name: 'tests_without_language', patch: { validators: false, langs: [] }, expected: { products: null, langs: NO_LANG, folder: null } },
    { name: 'documents_without_language', patch: { validators: false, tests: false, langs: [] }, expected: { products: null, langs: null, folder: null } },
    { name: 'no_folder', patch: { outDir: '' }, expected: { products: null, langs: null, folder: NO_FOLDER } }
  ])('returns the message under each field for $name', ({ patch, expected }) => {
    expect(choiceMessages(choice(patch), ja)).toEqual(expected)
  })
})

describe('hasMessages', () => {
  it.each([
    { name: 'none', messages: { products: null, langs: null, folder: null }, expected: false },
    { name: 'products', messages: { products: NO_PRODUCT, langs: null, folder: null }, expected: true },
    { name: 'langs', messages: { products: null, langs: NO_LANG, folder: null }, expected: true },
    { name: 'folder', messages: { products: null, langs: null, folder: NO_FOLDER }, expected: true }
  ])('returns $expected for $name', ({ messages, expected }) => {
    expect(hasMessages(messages)).toBe(expected)
  })
})

describe('failureText', () => {
  it.each([
    { name: 'spec', failure: { ok: false as const, code: 'spec' as const, messages: ['あああ', 'abc'] }, expected: 'あああ\nabc' },
    { name: 'write', failure: { ok: false as const, code: 'write' as const, messages: ['abc'] }, expected: 'abc' },
    { name: 'request', failure: { ok: false as const, code: 'request' as const, messages: [] }, expected: ja.generate.badRequest }
  ])('returns the text of the error dialog for the $name code', ({ failure, expected }) => {
    expect(failureText(failure, ja)).toBe(expected)
  })
})

describe('standInFiles', () => {
  const request = (patch: Partial<GenerateRequest>): GenerateRequest => ({
    yaml: toYaml({ ...emptyDraft(), endpoint: 'users.create' }),
    documents: true,
    validators: true,
    tests: true,
    langs: ['typescript', 'python', 'java'],
    outDir: 'C:/work/api',
    ...patch
  })
  const root = 'C:/work/api'

  it.each([
    { name: 'documents_only', patch: { validators: false, tests: false, langs: [] }, expected: [`${root}/docs/openapi.yaml`, `${root}/docs/api-spec.md`] },
    {
      name: 'typescript_validator',
      patch: { documents: false, tests: false, langs: ['typescript' as const] },
      expected: [`${root}/typescript/users.create.validator.ts`]
    },
    {
      name: 'typescript_tests',
      patch: { documents: false, validators: false, langs: ['typescript' as const] },
      expected: [`${root}/typescript/users.create.validator.test.ts`, `${root}/typescript/users.create.patterns.json`]
    },
    {
      name: 'python_validator_and_tests',
      patch: { documents: false, langs: ['python' as const] },
      expected: [`${root}/python/users_create_validator.py`, `${root}/python/test_users_create_validator.py`, `${root}/python/users.create.patterns.json`]
    },
    {
      name: 'java_validator_and_tests',
      patch: { documents: false, langs: ['java' as const] },
      expected: [
        `${root}/java/main/java/apitool/generated/UsersCreateValidator.java`,
        `${root}/java/test/java/apitool/generated/UsersCreateValidatorTest.java`,
        `${root}/java/test/resources/apitool/generated/users.create.patterns.json`
      ]
    }
  ])('lists the paths the main process writes for $name', ({ patch, expected }) => {
    expect(standInFiles(request(patch))).toEqual(expected)
  })

  describe('with a platform', () => {
    const withPlatform = (platform: 'aws-lambda' | 'azure-functions' | 'google-cloud-functions', patch: Partial<GenerateRequest>): GenerateRequest =>
      request({ yaml: toYaml({ ...emptyDraft(), endpoint: 'users.create', platform }), documents: false, ...patch })

    it.each([
      {
        name: 'typescript_aws_lambda',
        platform: 'aws-lambda' as const,
        lang: 'typescript' as const,
        expected: [
          `${root}/typescript/users.create.validator.ts`,
          `${root}/typescript/users.create.aws-lambda.ts`,
          `${root}/typescript/users.create.aws-lambda.handler.ts`,
          `${root}/typescript/users.create.validator.test.ts`,
          `${root}/typescript/users.create.patterns.json`,
          `${root}/typescript/users.create.aws-lambda.test.ts`,
          `${root}/typescript/users.create.requests.json`
        ]
      },
      {
        name: 'python_azure_functions',
        platform: 'azure-functions' as const,
        lang: 'python' as const,
        expected: [
          `${root}/python/users_create_validator.py`,
          `${root}/python/users_create_azure_functions.py`,
          `${root}/python/users_create_azure_functions_handler.py`,
          `${root}/python/test_users_create_validator.py`,
          `${root}/python/users.create.patterns.json`,
          `${root}/python/test_users_create_azure_functions.py`,
          `${root}/python/users.create.requests.json`
        ]
      },
      {
        name: 'java_aws_lambda',
        platform: 'aws-lambda' as const,
        lang: 'java' as const,
        expected: [
          `${root}/java/main/java/apitool/generated/UsersCreateValidator.java`,
          `${root}/java/main/java/apitool/generated/UsersCreateAwsLambda.java`,
          `${root}/java/main/java/apitool/handlers/UsersCreateAwsLambdaHandler.java`,
          `${root}/java/test/java/apitool/generated/UsersCreateValidatorTest.java`,
          `${root}/java/test/resources/apitool/generated/users.create.patterns.json`,
          `${root}/java/test/java/apitool/generated/UsersCreateAwsLambdaTest.java`,
          `${root}/java/test/resources/apitool/generated/users.create.requests.json`
        ]
      },
      {
        name: 'java_azure_functions',
        platform: 'azure-functions' as const,
        lang: 'java' as const,
        expected: [
          `${root}/java/main/java/apitool/generated/UsersCreateValidator.java`,
          `${root}/java/main/java/apitool/generated/UsersCreateAzureFunctions.java`,
          `${root}/java/main/java/apitool/handlers/UsersCreateAzureFunctionsHandler.java`,
          `${root}/java/test/java/apitool/generated/UsersCreateValidatorTest.java`,
          `${root}/java/test/resources/apitool/generated/users.create.patterns.json`,
          `${root}/java/test/java/apitool/generated/UsersCreateAzureFunctionsTest.java`,
          `${root}/java/test/resources/apitool/generated/users.create.requests.json`
        ]
      },
      {
        name: 'typescript_google_cloud_functions',
        platform: 'google-cloud-functions' as const,
        lang: 'typescript' as const,
        expected: [
          `${root}/typescript/users.create.validator.ts`,
          `${root}/typescript/users.create.google-cloud-functions.ts`,
          `${root}/typescript/users.create.google-cloud-functions.handler.ts`,
          `${root}/typescript/users.create.validator.test.ts`,
          `${root}/typescript/users.create.patterns.json`,
          `${root}/typescript/users.create.google-cloud-functions.test.ts`,
          `${root}/typescript/users.create.requests.json`
        ]
      }
    ])('lists the handler files after the validator files for $name', ({ platform, lang, expected }) => {
      expect(standInFiles(withPlatform(platform, { langs: [lang] }))).toEqual(expected)
    })

    it.each([
      {
        name: 'validators_only',
        patch: { tests: false },
        expected: [
          `${root}/typescript/users.create.validator.ts`,
          `${root}/typescript/users.create.aws-lambda.ts`,
          `${root}/typescript/users.create.aws-lambda.handler.ts`
        ]
      },
      {
        name: 'tests_only',
        patch: { validators: false },
        expected: [
          `${root}/typescript/users.create.validator.test.ts`,
          `${root}/typescript/users.create.patterns.json`,
          `${root}/typescript/users.create.aws-lambda.test.ts`,
          `${root}/typescript/users.create.requests.json`
        ]
      }
    ])('lists the handler files of the chosen products alone for $name', ({ patch, expected }) => {
      expect(standInFiles(withPlatform('aws-lambda', { langs: ['typescript'], ...patch }))).toEqual(expected)
    })
  })

  it('lists the documents first and then each language in the order of the request', () => {
    const files = standInFiles(request({}))
    expect(files).toHaveLength(2 + 3 + 3 + 3)
    expect(files.slice(0, 2)).toEqual([`${root}/docs/openapi.yaml`, `${root}/docs/api-spec.md`])
    expect(files[2]).toBe(`${root}/typescript/users.create.validator.ts`)
    expect(files[5]).toBe(`${root}/python/users_create_validator.py`)
    expect(files[8]).toBe(`${root}/java/main/java/apitool/generated/UsersCreateValidator.java`)
  })
})

describe('choiceMessages in English', () => {
  it.each([
    {
      name: 'nothing_ticked_and_no_folder',
      patch: { documents: false, validators: false, tests: false, langs: [], outDir: '' },
      expected: { products: en.generate.noProduct, langs: null, folder: en.generate.noFolder }
    },
    { name: 'code_without_language', patch: { langs: [] }, expected: { products: null, langs: en.generate.noLanguage, folder: null } }
  ])('returns the message under each field for $name', ({ patch, expected }) => {
    expect(choiceMessages(choice(patch), en)).toEqual(expected)
  })
})

describe('failureMessage', () => {
  it.each([
    {
      name: 'spec_in_japanese',
      strings: ja,
      failure: { ok: false as const, code: 'spec' as const, messages: ['abc', 'abc2'] },
      expected: [{ text: 'abc\nabc2', english: true }]
    },
    {
      name: 'spec_in_english',
      strings: en,
      failure: { ok: false as const, code: 'spec' as const, messages: ['abc'] },
      expected: [{ text: 'abc', english: true }]
    },
    {
      name: 'request_in_japanese',
      strings: ja,
      failure: { ok: false as const, code: 'request' as const, messages: [] },
      expected: ja.generate.badRequest
    },
    {
      name: 'request_in_english',
      strings: en,
      failure: { ok: false as const, code: 'request' as const, messages: [] },
      expected: en.generate.badRequest
    }
  ])('returns the dialog text of the $name case', ({ strings, failure, expected }) => {
    expect(failureMessage(failure, strings)).toEqual(expected)
  })
})
