/**
 * `@strutvane/pdf/provider`: wires PDFs into an app. The installer lists
 * {@link PdfServiceProvider} in `bootstrap/providers.ts`.
 *
 * It connects to the app only through the framework's public seams (integration map):
 *
 * - **Container tokens:** its own `PdfServiceToken` (what `pdf()` returns); `StorageManagerToken`
 *   (stored PDFs and images), `QueueManagerToken` when the app has a queue (the render job),
 *   `LoggerToken`, `ErrorRegistryToken` and `MessagesToken` from the framework; its `pdf.*` message
 *   catalog through `app.addMessages()`.
 * - No routes, no migrations, no `.env` keys: downloads go through the app's own routes, which
 *   decide who may read what.
 *
 * Failure scenarios:
 * - **Invalid `config/pdf.ts`:** `register()` fails naming the setting.
 * - **A font file missing, too large or outside the app:** `boot()` fails naming the font.
 * - **A renderer package at another version than the checks were written for:** every render
 *   fails with `pdf_render_failed` naming it (`render/versions.ts`).
 * - **No queue configured:** one debug line at boot; `pdf().queue()` answers
 *   `pdf_queue_unavailable`, everything else works.
 * - **The PDF disk is public** (`visibility: 'public'` in `config/filesystems.ts`): a warning at
 *   boot, because a public disk is served by URL whatever each file's visibility.
 * - **The render job's timeout doesn't stay 5 s below the queue connection's `retryAfter`:** a
 *   warning at boot naming both numbers, because the framework refuses every dispatch of that job
 *   (`queue_timeout_not_below_retry_after`, thrown by `pdf().queue()`).
 *
 * @module
 */
import { type Application, ServiceProvider, StorageManagerToken } from '@strutvane/framework'
import type { Logger } from '@strutvane/framework/contracts'
import {
  currentContext,
  ErrorRegistryToken,
  LoggerToken,
  MessagesToken,
} from '@strutvane/framework/core'
import {
  type QueueManager,
  QueueManagerToken,
  type RegisteredJob,
} from '@strutvane/framework/queue'
import { registerPdfErrors } from './errors.ts'
import { readFonts } from './fonts.ts'
import { renderJob } from './job.ts'
import { PDF_MESSAGES_EN } from './messages.ts'
import { isPublicDisk } from './public-disk.ts'
import { PdfService } from './service.ts'
import { CONFIG_KEY, type PdfQueueSettings, type PdfSettings, resolveSettings } from './settings.ts'
import { PdfServiceToken } from './tokens.ts'

export { PdfServiceToken } from './tokens.ts'

/**
 * The service provider (see the module docs).
 *
 * @example
 * // bootstrap/providers.ts
 * const providers: readonly AnyProvider[] = [AppServiceProvider, PdfServiceProvider]
 */
export class PdfServiceProvider extends ServiceProvider {
  #settings: PdfSettings | undefined
  #job: RegisteredJob | undefined

  /** The resolved settings (after `register()`). */
  get settings(): PdfSettings | undefined {
    return this.#settings
  }

  override register(app: Application): void {
    const repository = app.configRepository
    const settings = resolveSettings(
      repository.has(CONFIG_KEY) ? repository.get(CONFIG_KEY) : undefined,
    )
    this.#settings = settings
    app.addMessages(PDF_MESSAGES_EN)
    let logger: Logger | undefined
    const service = new PdfService({
      settings,
      storage: () => app.make(StorageManagerToken),
      logger: () => {
        logger ??= app.make(LoggerToken).child({ module: 'pdf' })
        return logger
      },
      queue: () => {
        const job = this.#job
        if (job === undefined || !app.container.has(QueueManagerToken)) return undefined
        const manager = app.make(QueueManagerToken)
        return { job, dispatch: (call) => manager.dispatch(call) }
      },
      texts: () => {
        const locale = currentContext()?.locale
        return {
          ...(app.container.has(MessagesToken) ? { messages: app.make(MessagesToken) } : {}),
          ...(locale === undefined ? {} : { locale }),
          verbose: app.configRepository.boolean('app.debug', false),
        }
      },
    })
    app.container.value(PdfServiceToken, service)
  }

  override async boot(app: Application): Promise<void> {
    const settings = this.#settings ?? resolveSettings(undefined)
    if (app.container.has(ErrorRegistryToken)) registerPdfErrors(app.make(ErrorRegistryToken))
    app.make(PdfServiceToken).setFonts(await readFonts(app.basePath, settings.fonts))
    const logger = app.make(LoggerToken).child({ module: 'pdf' })
    const disk =
      settings.disk ??
      (app.container.has(StorageManagerToken)
        ? app.make(StorageManagerToken).defaultDisk
        : undefined)
    const repository = app.configRepository
    if (
      disk !== undefined &&
      isPublicDisk(repository.has('filesystems') ? repository.get('filesystems') : undefined, disk)
    )
      logger.warn('pdf: the disk PDFs are stored on is public', {
        disk,
        hint: "Set disk in config/pdf.ts to a private disk: a disk with visibility 'public' is served by URL.",
      })
    if (app.container.has(QueueManagerToken)) {
      const job = renderJob(() => app.make(PdfServiceToken), settings.queue)
      const manager = app.make(QueueManagerToken)
      manager.jobs.register(job)
      this.#job = job
      warnIfTimeoutDoesNotFit(manager, settings.queue, logger)
    } else
      logger.debug('pdf: no queue is configured; pdf().queue() is unavailable', {
        hint: 'Add config/queue.ts to render PDFs on a worker.',
      })
  }
}

/**
 * Seconds a job's timeout must stay below its connection's `retryAfter`: the framework's
 * reservation margin (RFC-0006 §4), which it checks at every dispatch.
 */
const RESERVATION_MARGIN_SECONDS = 5

/**
 * Warn at boot when the render job's timeout doesn't fit the queue connection it is dispatched
 * on: the framework would refuse every `pdf().queue()` call, and an app should learn that when it
 * starts, not from its first queued invoice. The `sync` connection (no driver) runs jobs at once
 * and has no reservation, so it never warns; an unknown connection is left to the dispatch, which
 * names it.
 */
function warnIfTimeoutDoesNotFit(
  manager: QueueManager,
  settings: PdfQueueSettings,
  logger: Logger,
): void {
  let connection: ReturnType<QueueManager['connection']>
  try {
    connection = manager.connection(settings.connection ?? undefined)
  } catch {
    return
  }
  if (connection.driver === undefined) return
  if (settings.timeout + RESERVATION_MARGIN_SECONDS < connection.retryAfter) return
  logger.warn('pdf: the render job timeout does not fit the queue connection', {
    connection: connection.name,
    timeout: settings.timeout,
    retryAfter: connection.retryAfter,
    hint: `Lower queue.timeout in config/pdf.ts to at most ${connection.retryAfter - RESERVATION_MARGIN_SECONDS - 1} (it must stay above limits.timeoutMs), or raise retryAfter of the "${connection.name}" connection in config/queue.ts above ${settings.timeout + RESERVATION_MARGIN_SECONDS}: until then pdf().queue() is refused.`,
  })
}

export default PdfServiceProvider
