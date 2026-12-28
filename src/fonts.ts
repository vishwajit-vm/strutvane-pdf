/**
 * Fonts (RFC-0032 §8).
 *
 * The 14 standard PDF fonts (Helvetica, Times, Courier families) need no setup. Other fonts are
 * files inside the app, listed in `config/pdf.ts`; the provider reads each one **once at boot**
 * ({@link readFonts}) and the render worker registers them from memory (`data:` sources), so
 * react-pdf never reads the disk or the network for a font. A missing, oversized or escaping file
 * stops the boot.
 *
 * react-pdf's font store is global to its thread. Nothing else runs in the render worker, but
 * {@link assertNoFetchingFonts} still runs before every render and fails closed if a remote font
 * or an emoji source (which fetches every emoji from a URL) is registered.
 *
 * @module
 */
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { Font } from '@react-pdf/renderer'
import { PdfError } from './errors.ts'
import type { FontSetting } from './settings.ts'

/** The largest font file read. */
export const MAX_FONT_BYTES: number = 20 * 1024 * 1024

/** react-pdf's built-in fonts: their sources are names, not files. */
const STANDARD_SOURCES = new Set([
  'Courier',
  'Courier-Bold',
  'Courier-Oblique',
  'Courier-BoldOblique',
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Helvetica-BoldOblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Times-BoldItalic',
  'Symbol',
  'ZapfDingbats',
])

const MIME: Readonly<Record<string, string>> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
}

/**
 * A font ready for the renderer: its file's bytes as a `data:` URL, so registering it never
 * reads the disk or the network.
 *
 * @example
 * const font: PdfFont = { family: 'Inter', src: 'data:font/ttf;base64,…', fontWeight: 400, fontStyle: 'normal' }
 */
export interface PdfFont {
  readonly family: string
  readonly src: string
  readonly fontWeight: number
  readonly fontStyle: 'normal' | 'italic' | 'oblique'
}

/**
 * Read the app's fonts (once, at boot).
 *
 * @throws PdfError `pdf_invalid_config` naming the font when a file is missing, too large, not a
 * file, or resolves (through a link) outside the app
 * @example
 * const fonts = await readFonts('/srv/shop', settings.fonts)
 */
export async function readFonts(
  basePath: string,
  fonts: readonly FontSetting[],
): Promise<readonly PdfFont[]> {
  if (fonts.length === 0) return []
  const root = await realpath(basePath)
  const out: PdfFont[] = []
  for (const [index, font] of fonts.entries()) {
    const bytes = await readFontFile(root, font.src, `fonts[${index}] (${font.family})`)
    const extension = font.src.slice(font.src.lastIndexOf('.') + 1).toLowerCase()
    out.push(
      Object.freeze({
        family: font.family,
        src: `data:${MIME[extension] ?? 'font/ttf'};base64,${Buffer.from(bytes).toString('base64')}`,
        fontWeight: font.fontWeight,
        fontStyle: font.fontStyle,
      }),
    )
  }
  return Object.freeze(out)
}

/** Keys already computed, per list. */
const keys = new WeakMap<readonly PdfFont[], string>()

/** The fonts registered in this thread's react-pdf store, by content key. */
let current: { readonly key: string; readonly families: readonly string[] } = {
  key: fontsKey([]),
  families: [],
}

/**
 * A stable key for a font list (to tell whether a worker already has it).
 *
 * @example
 * fontsKey(fonts) // 'f3a1…'
 */
export function fontsKey(fonts: readonly PdfFont[]): string {
  // Fonts can be megabytes of base64: hash a given list once (lists are read once at boot).
  const known = keys.get(fonts)
  if (known !== undefined) return known
  const key = createHash('sha256').update(JSON.stringify(fonts)).digest('hex')
  keys.set(fonts, key)
  return key
}

/**
 * Make react-pdf's store (global to the thread) hold exactly these fonts besides the standard
 * ones: families from an earlier list are removed first, so a changed file never leaves its old
 * source behind.
 *
 * @example
 * loadFonts(fonts)
 */
export function loadFonts(fonts: readonly PdfFont[]): void {
  const key = fontsKey(fonts)
  if (key === current.key) return
  const store = Font.getRegisteredFonts() as Record<string, unknown>
  for (const family of current.families) delete store[family]
  for (const font of fonts) Font.register({ ...font })
  current = { key, families: [...new Set(fonts.map((font) => font.family))] }
}

async function readFontFile(root: string, src: string, where: string): Promise<Uint8Array> {
  const fail = (problem: string): PdfError =>
    new PdfError('pdf_invalid_config', {
      message: `config/pdf.ts: ${where}: ${problem}`,
      hint: 'Put the font file inside the app (for example resources/fonts/) and list its path relative to the app root.',
    })
  let file: string
  try {
    file = await realpath(resolve(root, src))
  } catch {
    throw fail('the file does not exist.')
  }
  const inside = relative(root, file)
  if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside))
    throw fail('the file resolves to a place outside the app.')
  const info = await stat(file)
  if (!info.isFile()) throw fail('it is not a file.')
  if (info.size > MAX_FONT_BYTES) throw fail(`the file is larger than ${MAX_FONT_BYTES} bytes.`)
  return new Uint8Array(await readFile(file))
}

/**
 * Fail closed if react-pdf's global font store would fetch or read anything while rendering: an
 * emoji source, or a font source that is neither a standard font nor a `data:` source (a URL or
 * a path someone registered with react-pdf's `Font` directly).
 *
 * @throws PdfError `pdf_render_failed`
 * @example
 * assertNoFetchingFonts()
 */
export function assertNoFetchingFonts(): void {
  if (Font.getEmojiSource() !== null)
    throw new PdfError('pdf_render_failed', {
      message:
        'An emoji source is registered with react-pdf; it would fetch images while rendering.',
      hint: 'Remove the Font.registerEmojiSource() call: @strutvane/pdf never fetches while rendering.',
    })
  for (const family of Object.values(Font.getRegisteredFonts()))
    for (const source of family.sources)
      if (!STANDARD_SOURCES.has(source.src) && !source.src.startsWith('data:'))
        throw new PdfError('pdf_render_failed', {
          message: `The font family ${family.family.slice(0, 64)} was registered from a URL or a path; it would be read while rendering.`,
          hint: 'List fonts in config/pdf.ts fonts instead of calling Font.register() directly.',
        })
}
