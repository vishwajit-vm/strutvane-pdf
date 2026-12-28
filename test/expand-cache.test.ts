/**
 * A data: image used many times is decoded once (decoding runs on the main thread, before the
 * render's deadline can stop it).
 */
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_LIMITS } from '../src/limits.ts'
import { Image } from '../src/primitives.ts'
import { dataUri, onePage, png } from './helpers/fixtures.ts'

const decodes = vi.hoisted(() => ({ count: 0 }))

vi.mock('../src/template/images.ts', async (original) => {
  const actual = await original<typeof import('../src/template/images.ts')>()
  return {
    ...actual,
    decodeDataImage: (...args: Parameters<typeof actual.decodeDataImage>) => {
      decodes.count += 1
      return actual.decodeDataImage(...args)
    },
  }
})

const { expandDocument } = await import('../src/template/expand.ts')

describe('image cache', () => {
  it('decodes each distinct data: URL once, however often it is used', () => {
    const uri = dataUri(png(1, 1))
    const other = dataUri(png(2, 1))
    const { stats } = expandDocument(
      onePage(
        ...Array.from({ length: 300 }, (_, i) => h(Image, { key: i, src: uri })),
        h(Image, { src: other }),
        h(Image, { src: other }),
      ),
      { limits: DEFAULT_LIMITS, schemes: [] },
    )
    expect(decodes.count).toBe(2)
    expect(stats.imagePixels).toBe(300 + 2 * 2)
    expect(stats.imageBytes).toBe(png(1, 1).length + png(2, 1).length)
  })
})
