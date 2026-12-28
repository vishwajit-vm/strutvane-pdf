/**
 * Render slots: at most `maxConcurrent` renders run at once in this process, at most `maxQueued`
 * wait, and the rest are turned away at once with `pdf_busy` (RFC-0032 §7).
 *
 * Why: layout is synchronous CPU work. Without a cap, a burst of download requests runs every
 * render at once, each one slower, until requests time out together. A short line keeps the
 * work bounded and tells callers to come back (`Retry-After`) instead of piling up.
 *
 * @module
 */
import { PdfError } from './errors.ts'

/**
 * A counting semaphore with a bounded wait line and cancellation.
 *
 * @example
 * const slots = new RenderSlots({ maxConcurrent: 2, maxQueued: 20 })
 * const release = await slots.acquire(signal)
 * try { await work() } finally { release() }
 */
export class RenderSlots {
  readonly #max: number
  readonly #maxQueued: number
  #running = 0
  readonly #waiting: { readonly start: () => void; readonly cancel: (reason: unknown) => void }[] =
    []

  constructor(options: { readonly maxConcurrent: number; readonly maxQueued: number }) {
    this.#max = options.maxConcurrent
    this.#maxQueued = options.maxQueued
  }

  /** Renders running now. */
  get running(): number {
    return this.#running
  }

  /** Renders waiting for a slot. */
  get waiting(): number {
    return this.#waiting.length
  }

  /**
   * Wait for a slot. Resolves to a `release` function (call it exactly once, in `finally`;
   * further calls do nothing).
   *
   * @throws PdfError `pdf_busy` when every slot is taken and the line is full; the signal's
   * reason when it aborts while waiting
   * @example
   * const release = await slots.acquire()
   */
  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted === true) return Promise.reject(signal.reason)
    if (this.#running < this.#max) {
      this.#running += 1
      return Promise.resolve(this.#releaser())
    }
    if (this.#waiting.length >= this.#maxQueued)
      return Promise.reject(
        new PdfError('pdf_busy', {
          message: `All ${this.#max} render slots are busy and ${this.#maxQueued} renders are waiting (limits.maxConcurrent, limits.maxQueued).`,
        }),
      )
    return new Promise<() => void>((resolve, reject) => {
      const onAbort = (): void => entry.cancel(signal?.reason)
      const entry = {
        start: () => {
          signal?.removeEventListener('abort', onAbort)
          this.#running += 1
          resolve(this.#releaser())
        },
        cancel: (reason: unknown) => {
          const index = this.#waiting.indexOf(entry)
          if (index !== -1) this.#waiting.splice(index, 1)
          reject(reason)
        },
      }
      this.#waiting.push(entry)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  #releaser(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.#running -= 1
      this.#waiting.shift()?.start()
    }
  }
}
