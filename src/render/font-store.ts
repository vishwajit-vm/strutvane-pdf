/**
 * react-pdf's font store, in the render worker only (RFC-0032 §8).
 *
 * The store is global to its thread, so the app's thread never loads it (the main entry and the
 * provider import nothing of the renderer): the worker registers exactly the app's fonts from
 * memory ({@link loadFonts}), and {@link assertNoFetchingFonts} runs before every render and
 * fails closed if a remote font or an emoji source (which fetches every emoji from a URL) is
 * registered.
 *
 * @module
 */
import { Font } from '@react-pdf/renderer'
import { PdfError } from '../errors.ts'
import { fontsKey, type PdfFont } from '../fonts.ts'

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

/** The fonts registered in this thread's react-pdf store, by content key. */
let current: { readonly key: string; readonly families: readonly string[] } = {
  key: fontsKey([]),
  families: [],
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
    throw new PdfError('pdf_render_failed', { detail: 'emoji_source', hint: 'emoji_source' })
  for (const family of Object.values(Font.getRegisteredFonts()))
    for (const source of family.sources)
      if (!STANDARD_SOURCES.has(source.src) && !source.src.startsWith('data:'))
        throw new PdfError('pdf_render_failed', {
          detail: 'font_remote',
          hint: 'font_register',
          params: { family: family.family.slice(0, 64) },
        })
}
