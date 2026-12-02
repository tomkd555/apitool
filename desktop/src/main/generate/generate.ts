import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ApitoolError } from '@apitool/core/errors'
import { runOperation } from '@apitool/core/operations'
import { LANGS, type GenerateRequest, type GenerateResult, type Lang } from '../../shared/api'

// A larger text is refused before it is parsed.
const MAX_YAML_LENGTH = 1_000_000

/**
 * Checks a request that arrived from the renderer.
 *
 * @param raw The argument as it arrived.
 * @param isOutputFolder Whether a path is a folder the app handed out as an output folder.
 * @returns The request, or null when a field has the wrong type, the request names nothing to
 *   write, code is asked for with no language, or the folder is another one.
 */
export function readRequest(raw: unknown, isOutputFolder: (path: string) => boolean): GenerateRequest | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { yaml, documents, validators, tests, langs, outDir } = raw as Record<string, unknown>
  if (typeof yaml !== 'string' || yaml.length > MAX_YAML_LENGTH) return null
  if (typeof documents !== 'boolean' || typeof validators !== 'boolean' || typeof tests !== 'boolean') return null
  if (!Array.isArray(langs) || langs.some((lang) => !LANGS.includes(lang as Lang)) || new Set(langs).size !== langs.length) return null
  if (typeof outDir !== 'string' || !isOutputFolder(outDir)) return null
  if (!documents && !validators && !tests) return null
  if ((validators || tests) && langs.length === 0) return null
  return { yaml, documents, validators, tests, langs: langs as Lang[], outDir }
}

/**
 * Writes the documents and the code of one spec with the operations of the apitool CLI: the
 * documents to `<outDir>/docs`, the code of each language to `<outDir>/<lang>`.
 *
 * @param request A request `readRequest` returned.
 * @param tempDir The folder that holds the spec while the files are written; a new folder is made in it and removed.
 */
export async function generate(request: GenerateRequest, tempDir: string): Promise<GenerateResult> {
  const specDir = await mkdtemp(join(tempDir, 'apitool-spec-'))
  try {
    const registered = await runOperation('register_endpoint', { spec_dir: specDir, spec: request.yaml })
    const endpoint = registered.endpoint as string
    const files: string[] = []
    const write = async (name: 'export_openapi' | 'generate_stubs' | 'generate_tests', args: Record<string, unknown>): Promise<void> => {
      const result = await runOperation(name, { spec_dir: specDir, ...args })
      files.push(...(result.files as string[]))
    }
    if (request.documents) await write('export_openapi', { out: join(request.outDir, 'docs') })
    for (const lang of request.langs) {
      const out = join(request.outDir, lang)
      if (request.validators) await write('generate_stubs', { endpoint, lang, out })
      if (request.tests) await write('generate_tests', { endpoint, lang, out })
    }
    return { ok: true, files }
  } catch (error) {
    if (!(error instanceof ApitoolError)) throw error
    // The request is checked before this call, so an `argument` error is a file apitool could not write.
    const code = error.errors.some((item) => item.code === 'argument') ? 'write' : 'spec'
    return { ok: false, code, messages: error.errors.map((item) => item.message) }
  } finally {
    await rm(specDir, { recursive: true, force: true })
  }
}
