/**
 * `PdfService`: what `pdf()` returns (RFC-0032 §5).
 *
 * Every entry point runs the same pipeline: wait for a render slot → expand and check the
 * template (`template/expand.ts`) → render with the driver under a deadline → re-check pages and
 * bytes against the limits → hand the document on (bytes, a download, a stored file). A failure
 * at any step is a {@link PdfError}; the log gets the template's name, the code, the page count,
 * the size and the time, never its props.
 *
 * @module
 */
import {
  assertSafeKey,
  FileNotFoundError,
  type StorageManager,
  tenantPrefix,
} from '@strutvane/framework'
import type { Logger, StorageDisk, StoredFile } from '@strutvane/framework/contracts'
import { currentTenant } from '@strutvane/framework/database'
import {
  assertPlainData,
  JobCall,
  type JsonData,
  type RegisteredJob,
} from '@strutvane/framework/queue'
import { createElement, type FunctionComponent, type ReactNode } from 'react'
import { PdfDocument } from './document.ts'
import { type PdfDriver, reactPdfDriver } from './driver.ts'
import { bytesError, issue, PdfError, pagesError, problemResponse, refused } from './errors.ts'
import type { PdfFont } from './fonts.ts'
import { type PdfResponseOptions, pdfResponse } from './http.ts'
import { narrowLimits, type PdfLimits } from './limits.ts'
import { type PdfTextSource, pdfText } from './messages.ts'
import { errorName } from './render/pool.ts'
import { NAME_PATTERN, type PdfSettings } from './settings.ts'
import { RenderSlots } from './slots.ts'
import { componentName, expandDocument } from './template/expand.ts'
import { sniffImage } from './template/images.ts'

/**
 * A template: a plain function of its props that returns a `Document`.
 *
 * @example
 * const InvoicePdf: PdfTemplate<{ number: string }> = ({ number }) => h(Document, null, h(Page, null, h(Text, null, number)))
 */
export type PdfTemplate<P> = (props: P) => ReactNode

/**
 * Options for one render.
 *
 * @example
 * const options: RenderOptions = { limits: { maxPages: 1 }, signal: request.signal }
 */
export interface RenderOptions {
  /** A registered driver; default `config/pdf.ts` `driver`. */
  readonly driver?: string
  /** Cancels waiting for a slot and the render. */
  readonly signal?: AbortSignal
  /** Lower limits for this render (never higher than the configured ones). */
  readonly limits?: Partial<PdfLimits>
}

/**
 * Where `store()` writes.
 *
 * @example
 * const target: StoreTarget = { key: 'invoices/inv-0042.pdf' }
 */
export interface StoreTarget {
  /** A storage key (lowercase segments; checked with the framework's `assertSafeKey`). */
  readonly key: string
  /** A disk from `config/filesystems.ts`; default `config/pdf.ts` `disk`, else the app's default. */
  readonly disk?: string
  /** Default `private`. */
  readonly visibility?: 'private' | 'public'
}

/**
 * Where a queued render writes, and the images it loads on the worker.
 *
 * @example
 * const target: QueueTarget = { key: 'invoices/inv-0042.pdf', images: { logo: 'branding/logo.png' } }
 */
export interface QueueTarget extends StoreTarget {
  /** Storage keys (on the same disk) loaded on the worker and passed as `props.images`. */
  readonly images?: Readonly<Record<string, string>>
  /** Seconds before the job may run. */
  readonly delay?: number
}

/**
 * What the provider gives the service.
 *
 * @example
 * new PdfService({ settings, storage: () => app.make(StorageManagerToken), logger: () => logger, queue: () => undefined })
 */
export interface PdfServiceOptions {
  readonly settings: PdfSettings
  /** The app's storage manager (resolved on first use). */
  readonly storage: () => StorageManager
  readonly logger: () => Logger
  /** The queue dispatcher and the render job, when the app has a queue. */
  readonly queue: () => QueueAccess | undefined
  /** The default driver (tests pass one with their own pool). */
  readonly driver?: PdfDriver
  /** Where problem texts come from in a request: the app's catalog and the request's locale. */
  readonly texts?: () => PdfTextSource
}

/**
 * How the service reaches the queue: a dispatcher and the registered job.
 *
 * @example
 * const access: QueueAccess = { dispatch: (call) => manager.dispatch(call), job }
 */
export interface QueueAccess {
  readonly dispatch: (call: JobCall) => Promise<string | undefined>
  readonly job: RegisteredJob
}

/**
 * The data of the `pdf.render` job (plain JSON).
 *
 * @example
 * const data: RenderJobData = { template: 'invoice', props: {}, key: 'invoices/1.pdf', disk: null, visibility: 'private', images: {} }
 */
export interface RenderJobData {
  readonly template: string
  readonly props: JsonData
  readonly key: string
  readonly disk: string | null
  readonly visibility: 'private' | 'public'
  readonly images: Readonly<Record<string, string>>
}

/** The most images a queued render may load. */
export const MAX_QUEUED_IMAGES = 20

/** The queue job's name (RFC-0032 §5.4). */
export const RENDER_JOB_NAME = 'pdf.render'

/**
 * The PDF service (see the module docs).
 *
 * @example
 * const document = await pdf().render(InvoicePdf, { number: 'INV-0042' })
 */
export class PdfService {
  readonly #options: PdfServiceOptions
  readonly #drivers = new Map<string, PdfDriver>()
  readonly #templates = new Map<string, PdfTemplate<never>>()
  readonly #slots: RenderSlots
  #fonts: readonly PdfFont[] = []

  constructor(options: PdfServiceOptions) {
    this.#options = options
    this.#drivers.set('react-pdf', options.driver ?? reactPdfDriver())
    this.#slots = new RenderSlots(options.settings.limits)
  }

  /** The resolved settings. */
  get settings(): PdfSettings {
    return this.#options.settings
  }

  /** Renders running and waiting now (for health checks and tests). */
  get load(): { readonly running: number; readonly waiting: number } {
    return { running: this.#slots.running, waiting: this.#slots.waiting }
  }

  /**
   * Add a driver (in a provider's `register()`). Names are unique and `react-pdf` can't be
   * replaced.
   *
   * @throws PdfError `pdf_invalid_config` for a bad or taken name
   * @example
   * pdf().extend(myDriver)
   */
  extend(driver: PdfDriver): this {
    if (!NAME_PATTERN.test(driver.name) || this.#drivers.has(driver.name))
      throw new PdfError('pdf_invalid_config', {
        detail: 'driver_name',
        params: { name: String(driver.name).slice(0, 64) },
      })
    this.#drivers.set(driver.name, driver)
    return this
  }

  /**
   * The app's fonts (the provider reads `config/pdf.ts` `fonts` at boot), passed to every render.
   *
   * @example
   * service.setFonts(await readFonts(app.basePath, settings.fonts))
   */
  setFonts(fonts: readonly PdfFont[]): void {
    this.#fonts = fonts
  }

  /** The fonts passed to every render (see {@link setFonts}). */
  get fonts(): readonly PdfFont[] {
    return this.#fonts
  }

  /** Registered driver names. */
  drivers(): readonly string[] {
    return [...this.#drivers.keys()]
  }

  /**
   * Register a template by name, for `queue()` (in a provider's `boot()`).
   *
   * @throws PdfError `pdf_invalid_config` for a bad or taken name
   * @example
   * pdf().template('invoice', InvoicePdf)
   */
  template<P extends object>(name: string, template: PdfTemplate<P>): this {
    if (!NAME_PATTERN.test(name) || typeof template !== 'function')
      throw new PdfError('pdf_invalid_config', { detail: 'template_name' })
    const existing = this.#templates.get(name)
    if (existing !== undefined && existing !== template)
      throw new PdfError('pdf_invalid_config', { detail: 'template_taken', params: { name } })
    this.#templates.set(name, template)
    return this
  }

  /** Registered template names. */
  templates(): readonly string[] {
    return [...this.#templates.keys()]
  }

  /**
   * Render a template to a PDF.
   *
   * @throws PdfError (see RFC-0032 §5.6)
   * @example
   * const document = await pdf().render(InvoicePdf, { number: 'INV-0042', lines })
   */
  async render<P extends object>(
    template: PdfTemplate<P>,
    props: P,
    options: RenderOptions = {},
  ): Promise<PdfDocument> {
    const name = componentName(template)
    const started = performance.now()
    const log = this.#options.logger()
    try {
      const document = await this.#render(template, props, options)
      log.debug('pdf: rendered', {
        template: name,
        pages: document.pages,
        bytes: document.size,
        ms: Math.round(performance.now() - started),
      })
      return document
    } catch (error) {
      const failure = failureName(error)
      log.warn('pdf: render failed', {
        template: name,
        code: error instanceof PdfError ? error.code : 'unexpected',
        ...(failure === undefined ? {} : { error: failure }),
        ms: Math.round(performance.now() - started),
      })
      throw error
    }
  }

  async #render<P extends object>(
    template: PdfTemplate<P>,
    props: P,
    options: RenderOptions,
  ): Promise<PdfDocument> {
    const { settings } = this.#options
    const limits = narrowLimits(settings.limits, options.limits)
    const driverName = options.driver ?? settings.driver
    const driver = this.#drivers.get(driverName)
    if (driver === undefined)
      throw new PdfError('pdf_invalid_config', {
        detail: 'driver_unknown',
        params: { name: driverName.slice(0, 64) },
      })
    const release = await this.#slots.acquire(options.signal)
    let rendering: Promise<unknown> | undefined
    try {
      const deadline = new AbortController()
      const timer = setTimeout(
        () =>
          deadline.abort(
            new PdfError('pdf_timeout', { detail: 'timeout', params: { max: limits.timeoutMs } }),
          ),
        limits.timeoutMs,
      )
      const signal =
        options.signal === undefined
          ? deadline.signal
          : AbortSignal.any([deadline.signal, options.signal])
      try {
        const { tree } = expandDocument(createElement(template as FunctionComponent<P>, props), {
          limits,
          schemes: settings.links.schemes,
        })
        signal.throwIfAborted()
        const work = driver.render(tree, { limits, fonts: this.#fonts, signal })
        rendering = work
        const result = await untilAborted(work, signal)
        if (result.pages < 1 || !startsWithPdf(result.bytes))
          throw new PdfError('pdf_render_failed', {
            detail: 'not_pdf',
            params: { driver: driver.name },
          })
        if (result.pages > limits.maxPages) throw pagesError(limits.maxPages)
        if (result.bytes.byteLength > limits.maxBytes) throw bytesError(limits.maxBytes)
        return new PdfDocument(result.bytes, result.pages)
      } finally {
        clearTimeout(timer)
      }
    } finally {
      // The slot is freed when the driver really settles (the default one terminates its worker
      // on abort), so a burst of timed-out renders can't run more than maxConcurrent at once.
      if (rendering === undefined) release()
      else rendering.then(release, release)
    }
  }

  /**
   * Render and answer with a download (`pdfResponse`).
   *
   * @example
   * return pdf().download(InvoicePdf, { invoice }, { filename: `Invoice ${invoice.number}.pdf` })
   */
  async download<P extends object>(
    template: PdfTemplate<P>,
    props: P,
    options: PdfResponseOptions & RenderOptions,
  ): Promise<Response> {
    return pdfResponse(await this.render(template, props, options), options)
  }

  /**
   * A download response for a rendered document (the same as {@link pdfResponse}).
   *
   * @example
   * return pdf().response(document, { filename: 'Report.pdf', inline: true })
   */
  response(document: PdfDocument | Uint8Array, options: PdfResponseOptions): Response {
    return pdfResponse(document, options)
  }

  /**
   * The `application/problem+json` response for a {@link PdfError}, its texts from the app's
   * catalog in the request's locale (an app can reword every `pdf.*` key). For every PDF error at
   * once, in `bootstrap/app.ts`: `exceptions.render(PdfError, (error) => pdf().problem(error))`.
   *
   * @example
   * catch (error) { if (isPdfError(error)) return pdf().problem(error); throw error }
   */
  problem(error: PdfError): Response {
    return problemResponse(error, this.#options.texts?.() ?? {})
  }

  /**
   * One of the package's texts in the app's catalog and the request's locale.
   *
   * @example
   * pdf().text('pdf.too_large.title')
   */
  text(key: string, params: Readonly<Record<string, string | number>> = {}): string {
    return pdfText(key, params, this.#options.texts?.() ?? {})
  }

  /**
   * Render and write the file to a framework disk: private by default, under the current
   * tenant's prefix inside a tenant. Writing the same key again overwrites it, so a retry is
   * idempotent.
   *
   * @throws PdfError `pdf_invalid_target` for an unsafe key or unknown disk (checked before
   * rendering), and every render error
   * @example
   * const file = await pdf().store(InvoicePdf, props, { key: 'invoices/inv-0042.pdf' })
   */
  async store<P extends object>(
    template: PdfTemplate<P>,
    props: P,
    target: StoreTarget & RenderOptions,
  ): Promise<StoredFile> {
    const disk = this.#disk(target.disk)
    checkKey(target.key)
    this.#checkScope(target.key)
    const visibility = checkVisibility(target.visibility)
    const document = await this.render(template, props, target)
    return disk.put(target.key, document.bytes, { contentType: 'application/pdf', visibility })
  }

  /**
   * Read an image from a framework disk (inside the current tenant's prefix), stopping at
   * `limits.maxImageBytes`, and check it is a PNG or JPEG within the pixel limit.
   *
   * @throws PdfError `pdf_invalid_target` (key, disk), `pdf_content_refused` (`image_not_found`,
   * `image_too_large`, `image_format`, `image_too_many_pixels`)
   * @example
   * const logo = await pdf().image('branding/logo.png')
   */
  async image(key: string, options: { readonly disk?: string } = {}): Promise<Buffer> {
    const disk = this.#disk(options.disk)
    checkKey(key)
    this.#checkScope(key)
    const { limits } = this.#options.settings
    let stream: ReadableStream<Uint8Array>
    try {
      stream = await disk.get(key)
    } catch (error) {
      if (
        error instanceof FileNotFoundError ||
        (error as { name?: unknown }).name === 'FileNotFoundError'
      )
        throw refused([issue(['image'], 'image_not_found')])
      throw error
    }
    const bytes = await readCapped(stream, limits.maxImageBytes)
    if (bytes === undefined)
      throw refused([issue(['image'], 'image_too_large', { max: limits.maxImageBytes })])
    const info = sniffImage(bytes)
    if (info === undefined) throw refused([issue(['image'], 'image_format')])
    if (info.width * info.height > limits.maxImagePixels)
      throw refused([issue(['image'], 'image_too_many_pixels', { max: limits.maxImagePixels })])
    return bytes
  }

  /**
   * Render a registered template on a queue worker and store it (RFC-0032 §5.4). `props` must
   * be plain JSON; `images` are storage keys loaded on the worker and passed as `props.images`.
   * The tenant is restored on the worker by the queue.
   *
   * @throws PdfError `pdf_unknown_template`, `pdf_queue_unavailable`, `pdf_invalid_target`,
   * `pdf_template_invalid` (props that aren't plain data)
   * @example
   * await pdf().queue('invoice', { number: 'INV-0042' }, { key: 'invoices/inv-0042.pdf' })
   */
  async queue(name: string, props: object, target: QueueTarget): Promise<string | undefined> {
    if (!this.#templates.has(name))
      throw new PdfError('pdf_unknown_template', {
        detail: 'template_unknown',
        params: { name: String(name).slice(0, 64) },
      })
    const access = this.#options.queue()
    if (access === undefined) throw new PdfError('pdf_queue_unavailable')
    const data = this.#jobData(name, props, target)
    const delay = target.delay
    return access.dispatch(
      new JobCall(access.job, data, {
        ...(this.settings.queue.connection === null
          ? {}
          : { connection: this.settings.queue.connection }),
        ...(this.settings.queue.queue === null ? {} : { queue: this.settings.queue.queue }),
        ...(delay === undefined ? {} : { delay }),
      }),
    )
  }

  #jobData(name: string, props: object, target: QueueTarget): RenderJobData {
    checkKey(target.key)
    // Checked here too, not only on the worker: the job runs without the request's context, so
    // a refusal there would only reach the queue's log, never the caller.
    this.#checkScope(target.key)
    if (target.disk !== undefined) this.#disk(target.disk)
    const images = target.images ?? {}
    const entries = Object.entries(images)
    if (entries.length > MAX_QUEUED_IMAGES)
      throw new PdfError('pdf_invalid_target', {
        detail: 'queue_images',
        params: { max: MAX_QUEUED_IMAGES },
      })
    for (const [imageName, key] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(imageName))
        throw new PdfError('pdf_invalid_target', { detail: 'queue_image_name' })
      checkKey(key)
      this.#checkScope(key)
    }
    let plain: JsonData
    try {
      plain = assertPlainData(props, 'props')
    } catch {
      throw new PdfError('pdf_template_invalid', { detail: 'queue_props' })
    }
    // The worker spreads props into an object (and adds images): anything else would only fail
    // there, after the caller has moved on.
    if (typeof plain !== 'object' || plain === null || Array.isArray(plain))
      throw new PdfError('pdf_template_invalid', { detail: 'queue_props' })
    // The worker passes the loaded images as props.images: props that already carry one would
    // be silently replaced, so the template would draw something other than what was sent.
    if (entries.length > 0 && Object.hasOwn(plain, 'images'))
      throw new PdfError('pdf_template_invalid', {
        detail: 'queue_props_images',
        hint: 'queue_props_images',
      })
    return {
      template: name,
      props: plain,
      key: target.key,
      disk: target.disk ?? null,
      visibility: checkVisibility(target.visibility),
      images: { ...images },
    }
  }

  /**
   * What the queue job runs: check the data again (it was signed, but an older deploy may have
   * queued another shape), load the images, render and store.
   *
   * @throws PdfError like {@link store}, and `pdf_unknown_template`
   * @example
   * await service.runJob(data, ctx.signal)
   */
  async runJob(data: unknown, signal?: AbortSignal): Promise<StoredFile> {
    const job = parseJobData(data)
    const template = this.#templates.get(job.template)
    if (template === undefined)
      throw new PdfError('pdf_unknown_template', {
        detail: 'template_unknown_worker',
        params: { name: job.template.slice(0, 64) },
      })
    const images: Record<string, Buffer> = {}
    for (const [imageName, key] of Object.entries(job.images))
      images[imageName] = await this.image(key, job.disk === null ? {} : { disk: job.disk })
    const props = (
      Object.keys(images).length === 0 ? job.props : { ...(job.props as object), images }
    ) as object
    return this.store(template as PdfTemplate<object>, props, {
      key: job.key,
      ...(job.disk === null ? {} : { disk: job.disk }),
      visibility: job.visibility,
      ...(signal === undefined ? {} : { signal }),
    })
  }

  /**
   * Outside a tenant context, a key under the tenants' folder names a team's file by its full
   * key: refuse it, in every app (the folder is the framework's, for `forTenant`; inside a
   * context every key is confined to the current team's folder anyway).
   */
  #checkScope(key: string): void {
    if (currentTenant() === undefined && underTenants(key))
      throw new PdfError('pdf_invalid_target', { detail: 'key_tenants', hint: 'key_tenants' })
  }

  /** The disk for `store`/`image`, confined to the current tenant inside one. */
  #disk(name: string | undefined): StorageDisk {
    const diskName = name ?? this.#options.settings.disk ?? undefined
    const manager = this.#options.storage()
    const tenant = currentTenant()
    try {
      return tenant === undefined ? manager.disk(diskName) : manager.forTenant(tenant, diskName)
    } catch (error) {
      throw new PdfError('pdf_invalid_target', {
        detail: 'disk_unknown',
        params: { disk: (diskName ?? manager.defaultDisk).slice(0, 64) },
        cause: error,
      })
    }
  }
}

/** The folder `StorageManager.forTenant` puts tenants' files in (`tenants/`). */
const TENANTS_ROOT: string = (() => {
  const sample = '00000000-0000-7000-8000-000000000000'
  const prefix = tenantPrefix(sample)
  return prefix.slice(0, prefix.indexOf(sample))
})()

function underTenants(key: string): boolean {
  return TENANTS_ROOT !== '' && key.toLowerCase().startsWith(TENANTS_ROOT.toLowerCase())
}

function checkKey(key: unknown): void {
  try {
    if (typeof key !== 'string') throw new TypeError('not a string')
    assertSafeKey(key)
  } catch (error) {
    throw new PdfError('pdf_invalid_target', { detail: 'key_unsafe', cause: error })
  }
}

function checkVisibility(value: unknown): 'private' | 'public' {
  if (value === undefined) return 'private'
  if (value !== 'private' && value !== 'public')
    throw new PdfError('pdf_invalid_target', { detail: 'visibility' })
  return value
}

const JOB_KEYS = ['template', 'props', 'key', 'disk', 'visibility', 'images'] as const

/**
 * Check the queue job's data: exactly the known keys, each of the right type.
 *
 * @throws PdfError `pdf_template_invalid`
 * @example
 * parseJobData(ctxData)
 */
export function parseJobData(data: unknown): RenderJobData {
  const bad = (): PdfError => new PdfError('pdf_template_invalid', { detail: 'job_data' })
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw bad()
  const record = data as Readonly<Record<string, unknown>>
  const keys = Object.keys(record)
  if (
    keys.length !== JOB_KEYS.length ||
    !keys.every((key) => (JOB_KEYS as readonly string[]).includes(key))
  )
    throw bad()
  const { template, props, key, disk, visibility, images } = record
  if (typeof template !== 'string' || !NAME_PATTERN.test(template)) throw bad()
  if (typeof props !== 'object' || props === null || Array.isArray(props)) throw bad()
  if (typeof key !== 'string') throw bad()
  if (disk !== null && (typeof disk !== 'string' || !NAME_PATTERN.test(disk))) throw bad()
  if (visibility !== 'private' && visibility !== 'public') throw bad()
  if (typeof images !== 'object' || images === null || Array.isArray(images)) throw bad()
  const imageEntries = Object.entries(images)
  if (
    imageEntries.length > MAX_QUEUED_IMAGES ||
    !imageEntries.every(
      ([name, value]) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) && typeof value === 'string',
    )
  )
    throw bad()
  return {
    template,
    props: props as JsonData,
    key,
    disk,
    visibility,
    images: images as Readonly<Record<string, string>>,
  }
}

/**
 * The renderer's error type for the log (RFC-0032 §5.6): the name a worker reported, or the
 * name of the cause. Never its message, which may hold the props.
 */
function failureName(error: unknown): string | undefined {
  if (!(error instanceof PdfError) || error.code !== 'pdf_render_failed') return undefined
  const reported = error.params['error']
  if (typeof reported === 'string') return errorName(reported)
  return error.cause instanceof Error ? errorName(error.cause.name) : undefined
}

/** Resolve with `work`, or reject with the signal's reason as soon as it aborts. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function startsWithPdf(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  )
}

/** Read a stream up to `max` bytes; `undefined` (and the stream cancelled) past it. */
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  max: number,
): Promise<Buffer | undefined> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel().catch(() => undefined)
        return undefined
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size)
}
