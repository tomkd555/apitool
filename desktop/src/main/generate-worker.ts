import type { GenerateRequest } from '../shared/api'
import { generate } from './generate/generate'

// The entry of the utility process that runs one generation: a large spec takes seconds, and the window stays responsive meanwhile.
process.parentPort.once('message', (event) => {
  const { request, tempDir } = event.data as { request: GenerateRequest; tempDir: string }
  generate(request, tempDir).then(
    (result) => process.parentPort.postMessage({ result }),
    (error: unknown) => process.parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) })
  )
})
