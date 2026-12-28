/**
 * Fonts: read once at boot from inside the app and registered from memory; a missing, oversized,
 * non-file or escaping font stops the boot; the global store is checked before each render.
 */
import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Font } from '@react-pdf/renderer'
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { assertNoFetchingFonts, MAX_FONT_BYTES, registerFonts } from '../src/fonts.ts'
import { resolveSettings } from '../src/settings.ts'
import { tempDir } from './helpers/fixtures.ts'

function app(files: Record<string, Uint8Array> = {}): string {
  const root = tempDir('pdf-fonts-')
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), bytes)
  }
  return root
}

const fonts = (...list: { family: string; src: string; fontWeight?: number }[]) =>
  resolveSettings({ fonts: list }).fonts

async function failure(work: Promise<unknown>): Promise<PdfError> {
  try {
    await work
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

describe('registerFonts', () => {
  it('registers fonts from memory, once per file', async () => {
    const root = app({
      'resources/fonts/a.ttf': new Uint8Array([1, 2, 3]),
      'resources/fonts/a-bold.woff2': new Uint8Array([4, 5]),
    })
    const list = fonts(
      { family: 'Acme', src: 'resources/fonts/a.ttf' },
      { family: 'Acme', src: 'resources/fonts/a-bold.woff2', fontWeight: 700 },
    )
    await registerFonts(root, list)
    await registerFonts(root, list)
    const sources = Font.getRegisteredFonts()['Acme']?.sources ?? []
    expect(sources).toHaveLength(2)
    expect(sources[0]?.src).toBe(
      `data:font/ttf;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
    )
    expect(sources[1]?.src.startsWith('data:font/woff2;base64,')).toBe(true)
    expect(() => assertNoFetchingFonts()).not.toThrow()
    await registerFonts(root, [])
  })

  it('refuses missing files, directories and oversized files', async () => {
    const root = app({ 'resources/fonts/ok.ttf': new Uint8Array([1]) })
    mkdirSync(join(root, 'resources/fonts/dir.ttf'))
    writeFileSync(join(root, 'resources/fonts/big.ttf'), new Uint8Array(1))
    truncateSync(join(root, 'resources/fonts/big.ttf'), MAX_FONT_BYTES + 1)
    const messages = []
    for (const src of [
      'resources/fonts/missing.ttf',
      'resources/fonts/dir.ttf',
      'resources/fonts/big.ttf',
    ])
      messages.push((await failure(registerFonts(root, fonts({ family: 'X', src })))).message)
    expect(messages[0]).toContain('does not exist')
    expect(messages[1]).toContain('not a file')
    expect(messages[2]).toContain('larger than')
  })

  it('refuses a link that leads outside the app', async () => {
    const outside = app({ 'secret.ttf': new Uint8Array([9]) })
    const root = app()
    mkdirSync(join(root, 'resources'), { recursive: true })
    try {
      symlinkSync(join(outside, 'secret.ttf'), join(root, 'resources', 'link.ttf'), 'file')
    } catch {
      // Creating links needs a privilege on Windows; the CI matrix runs this on Linux and macOS.
      return
    }
    const error = await failure(
      registerFonts(root, fonts({ family: 'X', src: 'resources/link.ttf' })),
    )
    expect(error.message).toContain('outside the app')
  })
})
