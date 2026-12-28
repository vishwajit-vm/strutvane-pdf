/**
 * Render limits (RFC-0032 §7): what bounds the work, memory and time one render may take.
 *
 * Elements, text and images are checked *before* layout, so a template can't hand the renderer
 * more work than they allow. Layout itself runs in a worker thread with a heap cap
 * (`maxMemoryMb`) that is terminated at `timeoutMs`, because synchronous layout can't be
 * interrupted any other way. The heap cap covers JavaScript objects only: decoded image buffers
 * live outside it, so `maxTotalImageDecodedBytes` budgets them. Pages and bytes are checked on the result, and the output is no
 * longer collected once it passes `maxBytes`.
 *
 * @module
 */
import { PdfError } from './errors.ts'
import type { PdfDetail, PdfParams } from './messages.ts'

/**
 * Every limit, resolved.
 *
 * @example
 * const limits: PdfLimits = { ...DEFAULT_LIMITS, maxPages: 50 }
 */
export interface PdfLimits {
  /** Pages in the finished document. */
  readonly maxPages: number
  /** Bytes of the finished document (it is built in memory). */
  readonly maxBytes: number
  /** Elements in the expanded template (primitives, after components ran). */
  readonly maxNodes: number
  /** Characters of text in the template. */
  readonly maxTextLength: number
  /** Bytes of one image. */
  readonly maxImageBytes: number
  /** Bytes of every image together. */
  readonly maxTotalImageBytes: number
  /** Pixels (width × height, read from the header) of one image. */
  readonly maxImagePixels: number
  /** Pixels of every image use together (the renderer decodes each use separately). */
  readonly maxTotalImagePixels: number
  /**
   * Decoded image bytes of every use together: a PNG's inflated data (from its header: a 5000 ×
   * 5000 16-bit RGBA picture is 200 MB, however small its file), a JPEG's file size (embedded
   * as is). Image buffers live outside the worker's heap cap.
   */
  readonly maxTotalImageDecodedBytes: number
  /**
   * JavaScript heap of the render worker, in MiB: past it the worker is stopped
   * (`pdf_too_large`). Decoded images are outside it (`maxTotalImageDecodedBytes`).
   */
  readonly maxMemoryMb: number
  /** Milliseconds one render may take before the caller gets `pdf_timeout`. */
  readonly timeoutMs: number
  /** Renders running at once in this process. */
  readonly maxConcurrent: number
  /** Renders waiting for a slot before new ones get `pdf_busy`. */
  readonly maxQueued: number
}

const MIB = 1024 * 1024

/**
 * The defaults: a long report fits; a runaway loop doesn't.
 *
 * @example
 * DEFAULT_LIMITS.maxPages // 500
 */
export const DEFAULT_LIMITS: PdfLimits = Object.freeze({
  maxPages: 500,
  maxBytes: 20 * MIB,
  maxNodes: 20_000,
  maxTextLength: 2_000_000,
  maxImageBytes: 5 * MIB,
  maxTotalImageBytes: 20 * MIB,
  maxImagePixels: 25_000_000,
  maxTotalImagePixels: 50_000_000,
  maxTotalImageDecodedBytes: 256 * MIB,
  maxMemoryMb: 512,
  timeoutMs: 30_000,
  maxConcurrent: 2,
  maxQueued: 20,
})

/**
 * The largest value config may set for each limit (a typo of three extra zeros must not turn a
 * limit off).
 *
 * @example
 * MAX_LIMITS.maxPages // 10000
 */
export const MAX_LIMITS: PdfLimits = Object.freeze({
  maxPages: 10_000,
  maxBytes: 200 * MIB,
  maxNodes: 1_000_000,
  maxTextLength: 50_000_000,
  maxImageBytes: 100 * MIB,
  maxTotalImageBytes: 500 * MIB,
  maxImagePixels: 268_435_456,
  maxTotalImagePixels: 2_000_000_000,
  maxTotalImageDecodedBytes: 4096 * MIB,
  maxMemoryMb: 8192,
  timeoutMs: 600_000,
  maxConcurrent: 64,
  maxQueued: 10_000,
})

/** The limit names, in a fixed order. */
export const LIMIT_KEYS: readonly (keyof PdfLimits)[] = Object.freeze(
  Object.keys(DEFAULT_LIMITS) as (keyof PdfLimits)[],
)

/**
 * Validate `limits` from `config/pdf.ts` over the defaults. Each value is a whole number from 1
 * to its maximum; unknown keys are refused.
 *
 * @throws PdfError `pdf_invalid_config`, naming the limit
 * @example
 * resolveLimits({ maxPages: 50 }).maxPages // 50
 */
export function resolveLimits(raw: unknown, where = 'limits'): PdfLimits {
  if (raw === undefined) return DEFAULT_LIMITS
  if (!isPlainObject(raw)) throw invalidLimit('config_object', { setting: where })
  const out: Record<string, number> = { ...DEFAULT_LIMITS }
  for (const [key, value] of Object.entries(raw)) {
    if (!(LIMIT_KEYS as readonly string[]).includes(key))
      throw invalidLimit('config_one_of', {
        setting: `${where}.${key.slice(0, 64)}`,
        allowed: LIMIT_KEYS.join(', '),
      })
    const max = MAX_LIMITS[key as keyof PdfLimits]
    const min = minimum(key)
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
      throw invalidLimit('config_whole', { setting: `${where}.${key}`, min, max })
    out[key] = value
  }
  return Object.freeze(out) as unknown as PdfLimits
}

/**
 * Apply a render's own limits: each may only be **lower** than the configured one, so a call
 * site can tighten a limit (a preview of one page) but never widen it.
 *
 * @throws PdfError `pdf_invalid_config` for a value that isn't a whole number from 1 up to the
 * configured limit
 * @example
 * narrowLimits(settings.limits, { maxPages: 1 })
 */
export function narrowLimits(
  base: PdfLimits,
  overrides: Partial<PdfLimits> | undefined,
): PdfLimits {
  if (overrides === undefined) return base
  if (!isPlainObject(overrides)) throw invalidLimit('config_object', { setting: 'limits' })
  const out: Record<string, number> = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue
    if (!(LIMIT_KEYS as readonly string[]).includes(key))
      throw invalidLimit('config_one_of', {
        setting: `limits.${key.slice(0, 64)}`,
        allowed: LIMIT_KEYS.join(', '),
      })
    const ceiling = base[key as keyof PdfLimits]
    const min = minimum(key)
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > ceiling)
      throw invalidLimit('config_whole_narrow', { setting: `limits.${key}`, min, max: ceiling })
    out[key] = value
  }
  return Object.freeze(out) as unknown as PdfLimits
}

/** The smallest value of a limit: a worker heap under 64 MiB can't even load the renderer. */
function minimum(key: string): number {
  return key === 'maxMemoryMb' ? 64 : 1
}

function invalidLimit(detail: PdfDetail, params: PdfParams): PdfError {
  return new PdfError('pdf_invalid_config', { detail, params })
}

/**
 * Is `value` a plain object (not an array, a class instance or `null`)?
 *
 * @example
 * isPlainObject({}) // true
 */
export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
