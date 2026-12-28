/**
 * Fonts (RFC-0032 §8).
 *
 * The 14 standard PDF fonts (Helvetica, Times, Courier families) need no setup. Other fonts are
 * files inside the app, listed in `config/pdf.ts`; the provider reads each one **once at boot**
 * and registers it from memory (a `data:` source), so react-pdf never reads the disk or the
 * network for a font afterwards. A missing, oversized or escaping file stops the boot.
 *
 * react-pdf's font store is global to the process. A template or another library could still
 * register a remote font or an emoji source (which fetches every emoji from a URL), so
 * {@link assertNoFetchingFonts} runs before every render and fails closed if one exists.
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

/** What this process registered already: `family/weight/style` → content hash. */
const registered = new Map<string, string>()

/**
 * Read the app's fonts and register them with react-pdf from memory. Registering the same file
 * again (a second app in one process, a test) is a no-op.
 *
 * @throws PdfError `pdf_invalid_config` naming the font when a file is missing, too large, not a
 * file, or resolves (through a link) outside the app
 * @example
 * await registerFonts('/srv/shop', settings.fonts)
 */
export async function registerFonts(
  basePath: string,
  fonts: readonly FontSetting[],
): Promise<void> {
  if (fonts.length === 0) return
  const root = await realpath(basePath)
  for (const [index, font] of fonts.entries()) {
    const where = `fonts[${index}] (${font.family})`
    const bytes = await readFontFile(root, font.src, where)
    const key = `${font.family}/${font.fontWeight}/${font.fontStyle}`
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (registered.get(key) === hash) continue
    registered.set(key, hash)
    const extension = font.src.slice(font.src.lastIndexOf('.') + 1).toLowerCase()
    Font.register({
      family: font.family,
      src: `data:${MIME[extension] ?? 'font/ttf'};base64,${Buffer.from(bytes).toString('base64')}`,
      fontWeight: font.fontWeight,
      fontStyle: font.fontStyle,
    })
  }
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
