/**
 * Fonts: read once at boot from inside the app as `data:` sources; a missing, oversized,
 * non-file or escaping font stops the boot; the renderer's store holds exactly the current list;
 * a fetching font or emoji source is refused before each render.
 */
import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Font } from '@react-pdf/renderer'
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { fontsKey, MAX_FONT_BYTES, type PdfFont, readFonts } from '../src/fonts.ts'
import { assertNoFetchingFonts, loadFonts } from '../src/render/font-store.ts'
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

describe('readFonts', () => {
  it('reads fonts into data: sources, frozen', async () => {
    const root = app({
      'resources/fonts/a.ttf': new Uint8Array([1, 2, 3]),
      'resources/fonts/a-bold.woff2': new Uint8Array([4, 5]),
    })
    const list = await readFonts(
      root,
      fonts(
        { family: 'Acme', src: 'resources/fonts/a.ttf' },
        { family: 'Acme', src: 'resources/fonts/a-bold.woff2', fontWeight: 700 },
      ),
    )
    expect(list).toEqual([
      {
        family: 'Acme',
        src: `data:font/ttf;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
        fontWeight: 400,
        fontStyle: 'normal',
      },
      expect.objectContaining({ fontWeight: 700 }),
    ])
    expect(list[1]?.src.startsWith('data:font/woff2;base64,')).toBe(true)
    expect(Object.isFrozen(list)).toBe(true)
    expect(await readFonts(root, [])).toEqual([])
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
      messages.push((await failure(readFonts(root, fonts({ family: 'X', src })))).message)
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
    const error = await failure(readFonts(root, fonts({ family: 'X', src: 'resources/link.ttf' })))
    expect(error.message).toContain('outside the app')
  })
})

describe('loadFonts', () => {
  const font = (family: string, byte: number): PdfFont => ({
    family,
    src: `data:font/ttf;base64,${Buffer.from([byte]).toString('base64')}`,
    fontWeight: 400,
    fontStyle: 'normal',
  })

  it('makes the store hold exactly the current list, and skips an unchanged one', () => {
    const store = () => Font.getRegisteredFonts() as Record<string, { sources: unknown[] }>
    loadFonts([font('One', 1), font('Two', 2)])
    expect(store()['One']?.sources).toHaveLength(1)
    loadFonts([font('One', 1), font('Two', 2)])
    expect(store()['One']?.sources).toHaveLength(1)
    loadFonts([font('One', 3)])
    expect(store()['One']?.sources).toHaveLength(1)
    expect(store()['Two']).toBeUndefined()
    expect(() => assertNoFetchingFonts()).not.toThrow()
    loadFonts([])
    expect(store()['One']).toBeUndefined()
    expect(store()['Helvetica']).toBeDefined()
  })

  it('keys a list by its content', () => {
    expect(fontsKey([font('A', 1)])).toBe(fontsKey([font('A', 1)]))
    expect(fontsKey([font('A', 1)])).not.toBe(fontsKey([font('A', 2)]))
  })
})
