/**
 * The messages between the render pool and its workers. Plain, structured-cloneable data.
 *
 * @module
 */
import type { PdfFont } from '../fonts.ts'
import type { PdfLimits } from '../limits.ts'
import type { PdfNode } from '../template/expand.ts'

/**
 * A render job (pool → worker). `fonts` is sent only when the worker doesn't have that list yet.
 *
 * @example
 * const job: WorkerJob = { id: 1, tree, limits }
 */
export interface WorkerJob {
  readonly id: number
  readonly tree: PdfNode
  readonly limits: PdfLimits
  readonly fonts?: readonly PdfFont[]
}

/**
 * A job's outcome (worker → pool). A failure carries a package error's code, catalog keys and
 * params (never text), or only `unexpected`, the error's type (its message may hold data, so it
 * stays in the worker).
 *
 * @example
 * const reply: WorkerReply = { id: 1, ok: true, bytes, pages: 2 }
 */
export type WorkerReply =
  | { readonly id: number; readonly ok: true; readonly bytes: Uint8Array; readonly pages: number }
  | {
      readonly id: number
      readonly ok: false
      readonly error:
        | {
            readonly code: string
            readonly detail: string
            readonly hint: string
            readonly params: Readonly<Record<string, unknown>>
          }
        | { readonly unexpected: string }
    }
