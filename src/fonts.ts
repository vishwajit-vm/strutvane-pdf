/**
 * Fonts (RFC-0032 §8).
 *
 * The 14 standard PDF fonts (Helvetica, Times, Courier families) need no setup. Other fonts are
 * files inside the app, listed in `config/pdf.ts`; the provider reads each one **once at boot**
 * ({@link readFonts}) and the render worker registers them from memory (`data:` sources), so
 * react-pdf never reads the disk or the network for a font. A missing, oversized or escaping file
 * stops the boot.
 *
 * This module runs on the app's thread and never loads the renderer: registering the fonts with
 * react-pdf's store (global to its thread) is the render worker's job (`render/font-store.ts`).
 *
 * @module
 */
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { PdfError } from './errors.ts'
import type { PdfDetail, PdfParams } from './messages.ts'
import type { FontSetting } from './settings.ts'

/** The largest font file read. */
export const MAX_FONT_BYTES: number = 20 * 1024 * 1024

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

async function readFontFile(root: string, src: string, where: string): Promise<Uint8Array> {
  const fail = (detail: PdfDetail, params: PdfParams = {}): PdfError =>
    new PdfError('pdf_invalid_config', {
      detail,
      hint: 'font_file',
      params: { setting: where, ...params },
    })
  let file: string
  try {
    file = await realpath(resolve(root, src))
  } catch {
    throw fail('font_missing')
  }
  const inside = relative(root, file)
  if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside))
    throw fail('font_outside')
  const info = await stat(file)
  if (!info.isFile()) throw fail('font_not_file')
  if (info.size > MAX_FONT_BYTES) throw fail('font_too_large', { max: MAX_FONT_BYTES })
  return new Uint8Array(await readFile(file))
}
