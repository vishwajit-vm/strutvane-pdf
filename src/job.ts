/**
 * The queue job behind `pdf().queue()` (RFC-0032 §5.4): renders a registered template on a
 * worker and stores it.
 *
 * Retries: a timeout, a busy worker or a renderer failure may pass on the next attempt, so the
 * job throws and the queue retries it (`config/pdf.ts` `queue.tries`). Errors that the same data
 * will always hit (refused content, an invalid template, an unknown template, a bad target, a
 * document over the limits) fail the job at once, without burning attempts. Storing writes the
 * same key every attempt, so a retry is idempotent.
 *
 * @module
 */
import { defineJob, type RegisteredJob } from '@strutvane/framework/queue'
import { PdfError, type PdfErrorCode } from './errors.ts'
import { type PdfService, RENDER_JOB_NAME } from './service.ts'
import type { PdfQueueSettings } from './settings.ts'

/** Codes the same data will always hit: no point retrying. */
const PERMANENT: ReadonlySet<PdfErrorCode> = new Set([
  'pdf_content_refused',
  'pdf_template_invalid',
  'pdf_template_failed',
  'pdf_unknown_template',
  'pdf_invalid_target',
  'pdf_too_large',
  'pdf_invalid_config',
])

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
        if (error instanceof PdfError && PERMANENT.has(error.code)) {
          ctx.log.warn('pdf: queued render failed for good', { code: error.code })
          ctx.fail(error.code)
          return
        }
        throw error
      }
    },
  })
}
