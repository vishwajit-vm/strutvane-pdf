/**
 * The render pool: runs renders in worker threads (RFC-0032 §7).
 *
 * Why workers: react-pdf's layout is synchronous. On the main thread, a document that lays out
 * slowly (thousands of lines, a page flood, huge pictures) blocks every request of the process,
 * and no timer can fire until it ends. In a worker it blocks only that worker, and at the
 * deadline the pool **terminates** it: the timeout is real, and the heap cap
 * (`limits.maxMemoryMb`, through `resourceLimits`) stops a document whose layout would eat the
 * JavaScript heap. Decoded image buffers live outside that heap; the image limits bound them
 * (`maxTotalImageDecodedBytes` above all).
 *
 * Workers are reused (starting one loads the renderer, which takes a while) and kept idle for a
 * short time, unreferenced so they never keep the process alive. A worker that timed out, was
 * aborted, crashed or ran out of memory is never reused.
 *
 * @module
 */
import { Worker } from 'node:worker_threads'
import { PdfError, type PdfErrorCode, PROBLEMS } from '../errors.ts'
import { fontsKey, type PdfFont } from '../fonts.ts'
import type { PdfLimits } from '../limits.ts'
import type { PdfNode } from '../template/expand.ts'
import type { WorkerJob, WorkerReply } from './protocol.ts'
import type { RenderTreeResult } from './tree.ts'

/**
 * Pool options.
 *
 * @example
 * new RenderPool({ maxIdle: 2, idleMs: 10_000 })
 */
export interface RenderPoolOptions {
  /** The worker script (default: the package's own). */
  readonly workerUrl?: URL
  /** Idle workers kept (default 4). */
  readonly maxIdle?: number
  /** How long an idle worker is kept, in milliseconds (default 30 s). */
  readonly idleMs?: number
}

/**
 * One render for the pool.
 *
 * @example
 * await pool.run({ tree, limits, fonts, signal })
 */
export interface PoolJob {
  readonly tree: PdfNode
  readonly limits: PdfLimits
  readonly fonts: readonly PdfFont[]
  /** Aborting it terminates the worker and rejects with the signal's reason. */
  readonly signal: AbortSignal
}

/** A worker with what the pool knows about it. */
interface Slot {
  readonly worker: Worker
  readonly memoryMb: number
  fontsKey: string | undefined
  timer: NodeJS.Timeout | undefined
}

/**
 * The package's worker script, next to this module: `render-worker.mjs` in the build,
 * `worker.ts` when running from source (tests; Node strips the types).
 */
function defaultWorkerUrl(): URL {
  const file = import.meta.url.endsWith('.ts') ? 'worker.ts' : 'render-worker.mjs'
  return new URL(`./${file}`, import.meta.url)
}

/**
 * The pool (see the module docs).
 *
 * @example
 * const { bytes, pages } = await pool.run({ tree, limits, fonts: [], signal })
 */
export class RenderPool {
  readonly #url: URL
  readonly #maxIdle: number
  readonly #idleMs: number
  readonly #idle: Slot[] = []
  readonly #busy = new Set<Slot>()
  #nextId = 1

  constructor(options: RenderPoolOptions = {}) {
    this.#url = options.workerUrl ?? defaultWorkerUrl()
    this.#maxIdle = options.maxIdle ?? 4
    this.#idleMs = options.idleMs ?? 30_000
  }

  /** Workers by state (for tests and health checks). */
  get size(): { readonly idle: number; readonly busy: number } {
    return { idle: this.#idle.length, busy: this.#busy.size }
  }

  /**
   * Run one render in a worker.
   *
   * @throws PdfError from the render; `pdf_too_large` when the worker passes its heap cap;
   * `pdf_render_failed` when it crashes; the signal's reason when it aborts
   * @example
   * await pool.run({ tree, limits, fonts, signal: AbortSignal.timeout(30_000) })
   */
  run(job: PoolJob): Promise<RenderTreeResult> {
    if (job.signal.aborted) return Promise.reject(job.signal.reason)
    const slot = this.#take(job.limits.maxMemoryMb)
    this.#busy.add(slot)
    const key = fontsKey(job.fonts)
    const message: WorkerJob = {
      id: this.#nextId++,
      tree: job.tree,
      limits: job.limits,
      ...(slot.fontsKey === key ? {} : { fonts: job.fonts }),
    }
    slot.fontsKey = key
    return new Promise<RenderTreeResult>((resolve, reject) => {
      const { worker } = slot
      const detach = (): void => {
        worker.off('message', onMessage)
        worker.off('error', onError)
        worker.off('exit', onExit)
        job.signal.removeEventListener('abort', onAbort)
        this.#busy.delete(slot)
      }
      // A failed render never reuses its worker, and settles only once the worker has really
      // stopped: the caller frees its render slot then, so a worker still busy in native code
      // can't run alongside the next one.
      const fail = (error: unknown): void => {
        detach()
        worker.terminate().then(
          () => reject(error),
          () => reject(error),
        )
      }
      const onMessage = (reply: WorkerReply): void => {
        if (reply.id !== message.id) return
        detach()
        this.#release(slot)
        if (reply.ok) resolve({ bytes: reply.bytes, pages: reply.pages })
        else reject(fromReply(reply.error))
      }
      const onError = (error: Error & { readonly code?: string }): void => {
        fail(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new PdfError('pdf_too_large', {
                message: `Rendering the document needed more than ${job.limits.maxMemoryMb} MiB (limits.maxMemoryMb).`,
              })
            : new PdfError('pdf_render_failed', {
                message: 'The render worker failed.',
                cause: error,
              }),
        )
      }
      const onExit = (): void => {
        fail(new PdfError('pdf_render_failed', { message: 'The render worker stopped.' }))
      }
      const onAbort = (): void => {
        fail(job.signal.reason)
      }
      worker.on('message', onMessage)
      worker.on('error', onError)
      worker.on('exit', onExit)
      job.signal.addEventListener('abort', onAbort, { once: true })
      worker.ref()
      try {
        worker.postMessage(message)
      } catch (error) {
        // Something in the tree could not be cloned (expansion copies props as plain data, so
        // this is a bug, not a template problem): never leave the worker busy.
        fail(
          new PdfError('pdf_render_failed', {
            message: 'The document could not be handed to the render worker.',
            cause: error,
          }),
        )
      }
    })
  }

  /**
   * Stop every worker (idle and busy; busy renders fail with `pdf_render_failed`).
   *
   * @example
   * await pool.close()
   */
  async close(): Promise<void> {
    const all = [...this.#idle.splice(0), ...this.#busy]
    for (const slot of all) clearTimeout(slot.timer)
    await Promise.all(all.map((slot) => slot.worker.terminate()))
  }

  #take(memoryMb: number): Slot {
    const index = this.#idle.findIndex((slot) => slot.memoryMb === memoryMb)
    if (index !== -1) {
      const [slot] = this.#idle.splice(index, 1)
      if (slot !== undefined) {
        clearTimeout(slot.timer)
        slot.timer = undefined
        return slot
      }
    }
    const worker = new Worker(this.#url, {
      resourceLimits: {
        maxOldGenerationSizeMb: memoryMb,
        maxYoungGenerationSizeMb: Math.min(64, Math.max(8, Math.floor(memoryMb / 8))),
      },
      // No piped stdio: it would keep the process alive while the worker idles. The worker
      // silences its own console (render/quiet.ts).
    })
    const slot: Slot = { worker, memoryMb, fontsKey: undefined, timer: undefined }
    // An idle worker that dies must not crash the process (an 'error' event with no listener
    // throws) and must leave the idle list; a busy one is handled by run().
    worker.on('error', () => undefined)
    worker.once('exit', () => {
      clearTimeout(slot.timer)
      const index = this.#idle.indexOf(slot)
      if (index !== -1) this.#idle.splice(index, 1)
    })
    return slot
  }

  #release(slot: Slot): void {
    slot.worker.unref()
    if (this.#idle.length >= this.#maxIdle) {
      void slot.worker.terminate()
      return
    }
    slot.timer = setTimeout(() => {
      const index = this.#idle.indexOf(slot)
      if (index !== -1) this.#idle.splice(index, 1)
      void slot.worker.terminate()
    }, this.#idleMs)
    slot.timer.unref()
    this.#idle.push(slot)
  }
}

/** Rebuild a worker's error: a known code keeps its message and hint; anything else is generic. */
function fromReply(error: Extract<WorkerReply, { ok: false }>['error']): PdfError {
  if ('code' in error && Object.hasOwn(PROBLEMS, error.code))
    return new PdfError(error.code as PdfErrorCode, { message: error.message, hint: error.hint })
  return new PdfError('pdf_render_failed', {
    message: `The renderer failed (${'unexpected' in error ? error.unexpected.slice(0, 64) : 'unknown error'}).`,
  })
}

let shared: RenderPool | undefined

/**
 * The process-wide pool the default driver uses: warm workers are shared by every app in the
 * process (tests boot many).
 *
 * @example
 * sharedPool().size
 */
export function sharedPool(): RenderPool {
  shared ??= new RenderPool()
  return shared
}
