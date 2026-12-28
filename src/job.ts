/**
 * The queue job behind `pdf().queue()` (RFC-0032 §5.4): renders a registered template on a
 * worker and stores it.
 *
 * Retries: only a busy worker (`pdf_busy`) and failures outside the package (a storage outage)
 * are retried (`config/pdf.ts` `queue.tries`). Every other package error is something the same
 * data will hit again (refused content, a template error, a document over a limit, a timeout, a
 * renderer failure), so the job fails at once: retrying a document that timed out would only
 * spend the worker's time again. Storing writes the same key every attempt, so a retry is
 * idempotent.
 *
 * @module
 */
import { defineJob, type RegisteredJob } from '@strutvane/framework/queue'
import { PdfError, type PdfErrorCode } from './errors.ts'
import { type PdfService, RENDER_JOB_NAME } from './service.ts'
import type { PdfQueueSettings } from './settings.ts'

/** Package errors worth another attempt: only a full line of renders. */
const RETRIED: ReadonlySet<PdfErrorCode> = new Set(['pdf_busy'])

/**
 * Define the render job for a service.
 *
 * @example
 * app.make(QueueManagerToken).jobs.register(renderJob(() => service, settings.queue))
 */
export function renderJob(service: () => PdfService, settings: PdfQueueSettings): RegisteredJob {
  return defineJob({
    name: RENDER_JOB_NAME,
    tries: settings.tries,
    timeout: settings.timeout,
    backoff: 'exponential',
    async handle(data: unknown, ctx) {
      try {
        await service().runJob(data, ctx.signal)
      } catch (error) {
        if (error instanceof PdfError && !RETRIED.has(error.code)) {
          ctx.log.warn('pdf: queued render failed for good', { code: error.code })
          ctx.fail(error.code)
          return
        }
        throw error
      }
    },
  })
}
