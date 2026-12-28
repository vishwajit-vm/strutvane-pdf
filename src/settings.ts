/**
 * `config/pdf.ts`, validated once at boot.
 *
 * Unknown keys are refused (a typo such as `limit` for `limits` must not silently keep the
 * defaults), and so is every value outside its documented shape: a wrong PDF setup is a boot
 * error that names the setting, never a quiet hole.
 *
 * @module
 */
import { PdfError } from './errors.ts'
import { isPlainObject, type PdfLimits, resolveLimits } from './limits.ts'

/** The config key (`config/pdf.ts`). */
export const CONFIG_KEY = 'pdf'

/** The default driver's name. */
export const DEFAULT_DRIVER = 'react-pdf'

/** The link schemes a document may use (and the default: all of them). */
export const LINK_SCHEMES: readonly string[] = Object.freeze(['https', 'http', 'mailto', 'tel'])

/** Font files the package reads (fontkit's formats, minus collections it refuses). */
export const FONT_EXTENSIONS: readonly string[] = Object.freeze(['.ttf', '.otf', '.woff', '.woff2'])

/** The most fonts `config/pdf.ts` may list. */
export const MAX_FONTS = 64

/**
 * One font from `config/pdf.ts`.
 *
 * @example
 * const bold: FontSetting = { family: 'Inter', src: 'resources/fonts/Inter-Bold.ttf', fontWeight: 700, fontStyle: 'normal' }
 */
export interface FontSetting {
  readonly family: string
  /** A path inside the app, relative to its root. */
  readonly src: string
  readonly fontWeight: number
  readonly fontStyle: 'normal' | 'italic' | 'oblique'
}

/**
 * Queue options for `pdf().queue()`.
 *
 * @example
 * const queue: PdfQueueSettings = { connection: null, queue: null, tries: 3, timeout: 120 }
 */
export interface PdfQueueSettings {
  /** The queue connection; `null` is the app's default. */
  readonly connection: string | null
  /** The queue name; `null` is the connection's default. */
  readonly queue: string | null
  readonly tries: number
  /** Seconds one attempt may take. */
  readonly timeout: number
}

/**
 * The resolved settings.
 *
 * @example
 * resolveSettings(undefined).driver // 'react-pdf'
 */
export interface PdfSettings {
  readonly driver: string
  /** The storage disk for `store()` and `image()`; `null` is the app's default disk. */
  readonly disk: string | null
  readonly fonts: readonly FontSetting[]
  readonly links: { readonly schemes: readonly string[] }
  readonly limits: PdfLimits
  readonly queue: PdfQueueSettings
}

const KNOWN_KEYS = ['driver', 'disk', 'fonts', 'links', 'limits', 'queue'] as const
const FONT_KEYS = ['family', 'src', 'fontWeight', 'fontStyle'] as const
const QUEUE_KEYS = ['connection', 'queue', 'tries', 'timeout'] as const

/** Driver and disk names: lowercase words joined by `-` or `_`. */
export const NAME_PATTERN: RegExp = /^[a-z][a-z0-9_-]{0,63}$/

/** A font family name: letters, digits, spaces and `-` / `_`, as fonts name themselves. */
const FAMILY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/

/**
 * Validate `config/pdf.ts` (or nothing: every value has a default).
 *
 * @throws PdfError `pdf_invalid_config`, naming the setting
 * @example
 * resolveSettings({ fonts: [{ family: 'Inter', src: 'resources/fonts/Inter.ttf' }], limits: { maxPages: 50 } })
 */
export function resolveSettings(input: unknown): PdfSettings {
  const raw = input ?? {}
  if (!isPlainObject(raw)) throw setting('(root)', 'an object')
  for (const key of Object.keys(raw))
    if (!(KNOWN_KEYS as readonly string[]).includes(key))
      throw setting(key.slice(0, 64), `one of the known settings (${KNOWN_KEYS.join(', ')})`)
  return Object.freeze({
    driver: name(raw['driver'], 'driver') ?? DEFAULT_DRIVER,
    disk: name(raw['disk'], 'disk') ?? null,
    fonts: fonts(raw['fonts']),
    links: links(raw['links']),
    limits: resolveLimits(raw['limits']),
    queue: queue(raw['queue'], resolveLimits(raw['limits']).timeoutMs),
  })
}

function name(raw: unknown, where: string): string | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string' || !NAME_PATTERN.test(raw))
    throw setting(where, 'null or a lowercase name (letters, digits, _ and -)')
  return raw
}

function fonts(raw: unknown): readonly FontSetting[] {
  if (raw === undefined) return Object.freeze([])
  if (!Array.isArray(raw) || raw.length > MAX_FONTS)
    throw setting('fonts', `a list of at most ${MAX_FONTS} fonts`)
  return Object.freeze(raw.map((item: unknown, index) => font(item, `fonts[${index}]`)))
}

function font(raw: unknown, where: string): FontSetting {
  if (!isPlainObject(raw))
    throw setting(where, "an object such as { family: 'Inter', src: 'resources/fonts/Inter.ttf' }")
  for (const key of Object.keys(raw))
    if (!(FONT_KEYS as readonly string[]).includes(key))
      throw setting(`${where}.${key.slice(0, 64)}`, `one of ${FONT_KEYS.join(', ')}`)
  const family = raw['family']
  if (typeof family !== 'string' || !FAMILY_PATTERN.test(family))
    throw setting(`${where}.family`, 'a family name (letters, digits, spaces, _ and -)')
  const weight = raw['fontWeight'] ?? 400
  if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 100 || weight > 900)
    throw setting(`${where}.fontWeight`, 'a whole number from 100 to 900')
  const style = raw['fontStyle'] ?? 'normal'
  if (style !== 'normal' && style !== 'italic' && style !== 'oblique')
    throw setting(`${where}.fontStyle`, "'normal', 'italic' or 'oblique'")
  return Object.freeze({
    family,
    src: fontPath(raw['src'], `${where}.src`),
    fontWeight: weight,
    fontStyle: style,
  })
}

/**
 * A font path must stay inside the app: relative, `/`-separated, no `.` or `..` segments, no
 * drive letter or URL scheme, no backslashes or control characters, and a font extension. The
 * provider resolves it against the app root and checks again that it stays inside.
 */
function fontPath(raw: unknown, where: string): string {
  const expected = `a path inside the app ending in ${FONT_EXTENSIONS.join(', ')}, such as resources/fonts/Inter.ttf`
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 255)
    throw setting(where, expected)
  const segments = raw.split('/')
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  const unsafeChars = /[\\:\u0000-\u001f\u007f]/
  const safe =
    !raw.startsWith('/') &&
    !unsafeChars.test(raw) &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..') &&
    FONT_EXTENSIONS.some((extension) => raw.toLowerCase().endsWith(extension))
  if (!safe) throw setting(where, expected)
  return raw
}

function links(raw: unknown): { readonly schemes: readonly string[] } {
  if (raw === undefined) return Object.freeze({ schemes: LINK_SCHEMES })
  if (!isPlainObject(raw)) throw setting('links', "an object such as { schemes: ['https'] }")
  for (const key of Object.keys(raw))
    if (key !== 'schemes') throw setting(`links.${key.slice(0, 64)}`, 'schemes')
  const schemes = raw['schemes']
  if (schemes === undefined) return Object.freeze({ schemes: LINK_SCHEMES })
  if (
    !Array.isArray(schemes) ||
    !schemes.every((item) => typeof item === 'string' && LINK_SCHEMES.includes(item))
  )
    throw setting(
      'links.schemes',
      `a list of: ${LINK_SCHEMES.join(', ')} (an empty list allows only #anchors)`,
    )
  return Object.freeze({ schemes: Object.freeze([...new Set(schemes as string[])]) })
}

/**
 * The queue settings. The job's timeout must outlast the render's (`limits.timeoutMs`): when the
 * queue aborts first, the abort isn't a package error, so the job would be retried and a document
 * that is merely slow would spend the worker's time `tries` times. The default leaves 30 s.
 */
function queue(raw: unknown, renderTimeoutMs: number): PdfQueueSettings {
  const floor = Math.ceil(renderTimeoutMs / 1000) + 30
  const defaults: PdfQueueSettings = {
    connection: null,
    queue: null,
    tries: 3,
    timeout: Math.min(3600, Math.max(120, floor)),
  }
  if (raw === undefined) return Object.freeze(defaults)
  if (!isPlainObject(raw)) throw setting('queue', 'an object')
  for (const key of Object.keys(raw))
    if (!(QUEUE_KEYS as readonly string[]).includes(key))
      throw setting(`queue.${key.slice(0, 64)}`, `one of ${QUEUE_KEYS.join(', ')}`)
  return Object.freeze({
    connection: name(raw['connection'], 'queue.connection') ?? null,
    queue: name(raw['queue'], 'queue.queue') ?? null,
    tries: whole(raw['tries'], 'queue.tries', 1, 25, defaults.tries),
    timeout: whole(
      raw['timeout'],
      'queue.timeout',
      Math.ceil(renderTimeoutMs / 1000) + 1,
      3600,
      defaults.timeout,
    ),
  })
}

function whole(raw: unknown, where: string, min: number, max: number, fallback: number): number {
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max)
    throw setting(where, `a whole number from ${min} to ${max}`)
  return raw
}

function setting(where: string, expected: string): PdfError {
  return new PdfError('pdf_invalid_config', {
    message: `config/pdf.ts: ${where} must be ${expected}.`,
  })
}
