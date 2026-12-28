/**
 * `@strutvane/pdf/provider`: wires PDFs into an app. The installer lists
 * {@link PdfServiceProvider} in `bootstrap/providers.ts`.
 *
 * It connects to the app only through the framework's public seams (integration map):
 *
 * - **Container tokens:** its own `PdfServiceToken` (what `pdf()` returns); `StorageManagerToken`
 *   (stored PDFs and images), `QueueManagerToken` when the app has a queue (the render job),
 *   `LoggerToken` and `ErrorRegistryToken` from the framework.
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
 *
 * @module
 */
import { type Application, ServiceProvider, StorageManagerToken } from '@strutvane/framework'
import type { Logger } from '@strutvane/framework/contracts'
import { ErrorRegistryToken, LoggerToken } from '@strutvane/framework/core'
import { QueueManagerToken, type RegisteredJob } from '@strutvane/framework/queue'
import { registerPdfErrors } from './errors.ts'
import { readFonts } from './fonts.ts'
import { renderJob } from './job.ts'
import { PdfService } from './service.ts'
import { CONFIG_KEY, type PdfSettings, resolveSettings } from './settings.ts'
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
    let logger: Logger | undefined
    const service = new PdfService({
      settings,
      storage: () => app.make(StorageManagerToken),
      logger: () => {
        logger ??= app.make(LoggerToken).child({ module: 'pdf' })
        return logger
      },
      tenancy: tenancyOn(app),
      queue: () => {
        const job = this.#job
        if (job === undefined || !app.container.has(QueueManagerToken)) return undefined
        const manager = app.make(QueueManagerToken)
        return { job, dispatch: (call) => manager.dispatch(call) }
      },
    })
    app.container.value(PdfServiceToken, service)
  }

  override async boot(app: Application): Promise<void> {
    const settings = this.#settings ?? resolveSettings(undefined)
    if (app.container.has(ErrorRegistryToken)) registerPdfErrors(app.make(ErrorRegistryToken))
    app.make(PdfServiceToken).setFonts(await readFonts(app.basePath, settings.fonts))
    const logger = app.make(LoggerToken).child({ module: 'pdf' })
    if (app.container.has(QueueManagerToken)) {
      const job = renderJob(() => app.make(PdfServiceToken), settings.queue)
      app.make(QueueManagerToken).jobs.register(job)
      this.#job = job
    } else
      logger.debug('pdf: no queue is configured; pdf().queue() is unavailable', {
        hint: 'Add config/queue.ts to render PDFs on a worker.',
      })
  }
}

export default PdfServiceProvider

/** Does the app use tenancy (`config/tenancy.ts` saying `enabled: true`)? */
function tenancyOn(app: Application): boolean {
  const repository = app.configRepository
  const tenancy: unknown = repository.has('tenancy') ? repository.get('tenancy') : undefined
  return (
    typeof tenancy === 'object' &&
    tenancy !== null &&
    (tenancy as { readonly enabled?: unknown }).enabled === true
  )
}
