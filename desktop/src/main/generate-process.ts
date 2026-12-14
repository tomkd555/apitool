import { utilityProcess, type UtilityProcess } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerateRequest, GenerateResult } from '../shared/api'
// aislop-ignore-next-line import/default -- the ?modulePath query is resolved by electron-vite
import workerPath from './generate-worker?modulePath'

type Answer = { result?: GenerateResult; error?: string }

let running: { child: UtilityProcess | null; cancelled: boolean } | null = null

/**
 * Runs one generation in a utility process.
 *
 * @param request A request `readRequest` returned.
 * @param tempDir The folder for the run's working files; a new folder is made in it and removed when the process ends.
 * @returns The result; `request` when another run is in progress, `cancelled` when `cancelGeneration` stopped this one.
 * @throws When the process ends without an answer.
 */
export async function runGeneration(request: GenerateRequest, tempDir: string): Promise<GenerateResult> {
  if (running !== null) return { ok: false, code: 'request', messages: [] }
  const run: { child: UtilityProcess | null; cancelled: boolean } = { child: null, cancelled: false }
  running = run
  let runDir: string | null = null
  try {
    const dir = await mkdtemp(join(tempDir, 'apitool-run-'))
    runDir = dir
    if (run.cancelled) return { ok: false, code: 'cancelled', messages: [] }
    const child = utilityProcess.fork(workerPath)
    run.child = child
    return await new Promise<GenerateResult>((resolve, reject) => {
      child.once('message', (answer: Answer) => {
        if (answer.result) resolve(answer.result)
        else reject(new Error(answer.error ?? 'generate: the process sent no result'))
      })
      child.once('exit', (code) => {
        if (run.cancelled) resolve({ ok: false, code: 'cancelled', messages: [] })
        else reject(new Error(`generate: the process ended with code ${code}`))
      })
      child.postMessage({ request, tempDir: dir })
    })
  } finally {
    running = null
    run.child?.kill()
    if (runDir !== null) await rm(runDir, { recursive: true, force: true })
  }
}

/** Stops the run in progress; false when none is running. */
export function cancelGeneration(): boolean {
  if (running === null) return false
  running.cancelled = true
  return running.child?.kill() ?? true
}
