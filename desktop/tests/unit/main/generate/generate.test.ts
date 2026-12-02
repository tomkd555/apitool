import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runOperation } from '@apitool/core/operations'
import type { GenerateRequest } from '../../../../src/shared/api'
import { generate, readRequest } from '../../../../src/main/generate/generate'

const FIXTURE = join(__dirname, '../../../../../tests/fixtures/specs/users.create.yaml')
const SPEC_YAML = readFileSync(FIXTURE, 'utf8')
const SPEC_WITHOUT_OUTPUT = SPEC_YAML.slice(0, SPEC_YAML.indexOf('output:'))

const accepted = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
  yaml: 'あああ',
  documents: true,
  validators: true,
  tests: true,
  langs: ['typescript', 'python'],
  outDir: '/work/abc',
  ...change
})

const isKnownFolder = (path: string): boolean => path === '/work/abc'

const toPosix = (path: string): string => path.replaceAll('\\', '/')

describe('readRequest', () => {
  it('returns the request when every field is valid', () => {
    const raw = accepted()

    expect(readRequest(raw, isKnownFolder)).toEqual(raw)
  })

  it.each([
    ['documents_only_with_no_language', accepted({ validators: false, tests: false, langs: [] })],
    ['validators_with_one_language', accepted({ documents: false, tests: false, langs: ['java'] })]
  ])('returns the request for %s', (_id, raw) => {
    expect(readRequest(raw, isKnownFolder)).toEqual(raw)
  })

  it('returns the request for a yaml text of 1,000,000 characters', () => {
    const raw = accepted({ yaml: 'a'.repeat(1_000_000) })

    expect(readRequest(raw, isKnownFolder)).toEqual(raw)
  })

  it.each([
    ['null', null],
    ['string', 'abc'],
    ['number', 5],
    ['yaml_number', accepted({ yaml: 5 })],
    ['yaml_missing', accepted({ yaml: undefined })],
    ['yaml_over_1000000', accepted({ yaml: 'a'.repeat(1_000_001) })],
    ['documents_string', accepted({ documents: 'true' })],
    ['validators_number', accepted({ validators: 1 })],
    ['tests_null', accepted({ tests: null })],
    ['langs_string', accepted({ langs: 'python' })],
    ['langs_unknown', accepted({ langs: ['ruby'] })],
    ['langs_non_string', accepted({ langs: [1] })],
    ['langs_twice', accepted({ langs: ['java', 'java'] })],
    ['outDir_number', accepted({ outDir: 5 })],
    ['outDir_refused', accepted({ outDir: '/other' })],
    ['nothing_to_write', accepted({ documents: false, validators: false, tests: false })],
    ['validators_without_language', accepted({ documents: false, tests: false, langs: [] })],
    ['tests_without_language', accepted({ documents: false, validators: false, langs: [] })]
  ])('returns null for %s', (_id, raw) => {
    expect(readRequest(raw, isKnownFolder)).toBeNull()
  })
})

describe('generate', () => {
  let work: string
  let tempDir: string
  let outDir: string
  let refDir: string

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'apitool-generate-'))
    tempDir = join(work, 'temp')
    outDir = join(work, 'out')
    refDir = join(work, 'ref')
    mkdirSync(tempDir)
  })

  afterEach(() => {
    rmSync(work, { recursive: true, force: true })
  })

  const request = (change: Partial<GenerateRequest> = {}): GenerateRequest => ({
    yaml: SPEC_YAML,
    documents: true,
    validators: true,
    tests: true,
    langs: ['typescript', 'python', 'java'],
    outDir,
    ...change
  })

  const referenceFiles = async (): Promise<string[]> => {
    const specDir = join(work, 'ref-spec')
    mkdirSync(specDir)
    await runOperation('register_endpoint', { spec_dir: specDir, spec: SPEC_YAML })
    const files: string[] = []
    const docs = await runOperation('export_openapi', { spec_dir: specDir, out: join(refDir, 'docs') })
    files.push(...(docs.files as string[]))
    for (const lang of ['typescript', 'python', 'java']) {
      for (const name of ['generate_stubs', 'generate_tests'] as const) {
        const result = await runOperation(name, { spec_dir: specDir, endpoint: 'users.create', lang, out: join(refDir, lang) })
        files.push(...(result.files as string[]))
      }
    }
    return files
  }

  const relativeTo = (base: string, paths: string[]): string[] => paths.map((path) => toPosix(relative(base, resolve(path)))).sort()

  it('returns paths under docs, typescript, python and java of the output folder', async () => {
    const result = await generate(request(), tempDir)

    expect(result.ok).toBe(true)
    const files = result.ok ? result.files : []
    expect(files.length).toBeGreaterThan(0)
    const roots = files.map((path) => toPosix(relative(outDir, resolve(path))).split('/')[0])
    expect(new Set(roots)).toEqual(new Set(['docs', 'typescript', 'python', 'java']))
  })

  it('writes the same file names as the core operations', async () => {
    const result = await generate(request(), tempDir)

    const files = result.ok ? result.files : []
    expect(relativeTo(outDir, files)).toEqual(relativeTo(refDir, await referenceFiles()))
  })

  it('writes the same file contents as the core operations', async () => {
    await generate(request(), tempDir)
    const reference = relativeTo(refDir, await referenceFiles())

    const actual = Object.fromEntries(reference.map((name) => [name, readFileSync(join(outDir, name), 'utf8')]))
    const expected = Object.fromEntries(reference.map((name) => [name, readFileSync(join(refDir, name), 'utf8')]))
    expect(actual).toEqual(expected)
  })

  it.each([
    ['documents_only', { validators: false, tests: false, langs: [] }, ['docs']],
    ['validators_in_python', { documents: false, tests: false, langs: ['python'] }, ['python']]
  ] as Array<[string, Partial<GenerateRequest>, string[]]>)('writes only the asked folders for %s', async (_id, change, expectedFolders) => {
    await generate(request(change), tempDir)

    expect(readdirSync(outDir).sort()).toEqual(expectedFolders)
  })

  it('leaves tempDir empty after a success', async () => {
    await generate(request(), tempDir)

    expect(readdirSync(tempDir)).toEqual([])
  })

  it('leaves tempDir empty after a spec failure', async () => {
    await generate(request({ yaml: SPEC_WITHOUT_OUTPUT }), tempDir)

    expect(readdirSync(tempDir)).toEqual([])
  })

  it('returns code spec with the message of apitool for a spec without output', async () => {
    const result = await generate(request({ yaml: SPEC_WITHOUT_OUTPUT }), tempDir)

    expect(result).toEqual({ ok: false, code: 'spec', messages: ['Write "output".'] })
  })

  it('returns code write when the output folder path is an existing file', async () => {
    const file = join(work, 'file.txt')
    writeFileSync(file, 'あああ')

    const result = await generate(request({ outDir: file }), tempDir)

    expect(result).toMatchObject({ ok: false, code: 'write' })
  })

  it('leaves tempDir empty after a write failure', async () => {
    const file = join(work, 'file.txt')
    writeFileSync(file, 'あああ')

    await generate(request({ outDir: file }), tempDir)

    expect(readdirSync(tempDir)).toEqual([])
  })
})
