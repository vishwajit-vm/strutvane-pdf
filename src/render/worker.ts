/**
 * The render worker's entry (built as `dist/render-worker.mjs`): receives jobs, renders them with
 * {@link renderTree}, replies. Only plumbing lives here; the rendering is tested in-thread.
 *
 * Its stdout and stderr are swallowed by the pool: react-pdf prints some warnings with
 * `console.*`, and they never reach the app's output or logs.
 *
 * @module
 */
import { parentPort } from 'node:worker_threads'
import { PdfError } from '../errors.ts'
import type { PdfFont } from '../fonts.ts'
import type { WorkerJob, WorkerReply } from './protocol.ts'
import { renderTree } from './tree.ts'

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
            ? { code: error.code, message: error.message, hint: error.hint }
            : { unexpected: error instanceof Error ? error.name : typeof error },
      }
      port.postMessage(reply)
    },
  )
})
