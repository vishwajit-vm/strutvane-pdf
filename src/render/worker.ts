/**
 * The render worker's entry (built as `dist/render-worker.mjs`): receives jobs, renders them with
 * {@link renderTree}, replies. Only plumbing lives here; the rendering is tested in-thread.
 *
 * `./quiet.ts` is imported first and silences the console before react-pdf loads: its warnings
 * never reach the app's output.
 *
 * @module
 */
// Must stay the first import: it silences the console before react-pdf is loaded.
import './quiet.ts'
import { parentPort } from 'node:worker_threads'
import { PdfError } from '../errors.ts'
import type { PdfFont } from '../fonts.ts'
import type { WorkerJob, WorkerReply } from './protocol.ts'

// Loaded only now, after quiet.ts ran: a static import would be hoisted (and a bundler puts
// external imports such as react-pdf first), so react-pdf could load with the console intact.
const { renderTree } = await import('./tree.ts')

let fonts: readonly PdfFont[] = []
const port = parentPort

port?.on('message', (job: WorkerJob) => {
  if (job.fonts !== undefined) fonts = job.fonts
  renderTree(job.tree, { limits: job.limits, fonts }).then(
    ({ bytes, pages }) => {
      const reply: WorkerReply = { id: job.id, ok: true, bytes, pages }
      port.postMessage(reply, [bytes.buffer as ArrayBuffer])
    },
    (error: unknown) => {
      const reply: WorkerReply = {
        id: job.id,
        ok: false,
        error:
          error instanceof PdfError
            ? {
                code: error.code,
                detail: error.detailKey,
                hint: error.hintKey,
                params: { ...error.params },
              }
            : { unexpected: error instanceof Error ? error.name : typeof error },
      }
      port.postMessage(reply)
    },
  )
})
