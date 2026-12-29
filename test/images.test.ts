/**
 * Image sniffing and data: URLs: real headers, malformed and hostile bytes (fuzzed: the parser
 * never throws and never reports a size it didn't read).
 */

import { deflateSync } from 'node:zlib'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodeDataImage, inspectPng, pngDataFits, sniffImage } from '../src/template/images.ts'
import {
  chunk,
  dataUri,
  ihdr,
  jpegHeader,
  PNG_SIGNATURE,
  png,
  twoHeaders,
  zlibBomb,
} from './helpers/fixtures.ts'

const pngOf = (...chunks: Buffer[]) => Buffer.concat([PNG_SIGNATURE, ...chunks])
const IEND = chunk('IEND', new Uint8Array())
const idat = (bytes: number) => chunk('IDAT', deflateSync(Buffer.alloc(bytes)))

describe('sniffImage', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(sniffImage(png(3, 5))).toMatchObject({
      format: 'png',
      width: 3,
      height: 5,
      decodedBytes: 5 * 10,
    })
    expect(sniffImage(jpegHeader(640, 480))?.decodedBytes).toBe(jpegHeader(640, 480).length)
    expect(sniffImage(jpegHeader(640, 480))).toMatchObject({
      format: 'jpg',
      width: 640,
      height: 480,
    })
    expect(sniffImage(jpegHeader(10, 20, 0xc2))).toMatchObject({
      format: 'jpg',
      width: 10,
      height: 20,
    })
  })

  it('reads a PNG inside a larger buffer (byteOffset)', () => {
    const bytes = png(7, 9)
    const padded = new Uint8Array(bytes.length + 10)
    padded.set(bytes, 10)
    expect(sniffImage(padded.subarray(10))).toMatchObject({ format: 'png', width: 7, height: 9 })
  })

  it('refuses other formats and broken headers', () => {
    const gif = new TextEncoder().encode('GIF89a\u0001\u0000\u0001\u0000')
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
    expect(sniffImage(gif)).toBeUndefined()
    expect(sniffImage(svg)).toBeUndefined()
    expect(sniffImage(new Uint8Array())).toBeUndefined()
    expect(sniffImage(png(1, 1).subarray(0, 20))).toBeUndefined()
    expect(sniffImage(png(1, 1, { width: 0, height: 1 }))).toBeUndefined()
    expect(sniffImage(png(1, 1, { width: 0x80000000, height: 1 }))).toBeUndefined()
    const notIhdr = png(1, 1)
    notIhdr[12] = 0x58
    expect(sniffImage(notIhdr)).toBeUndefined()
    const badLength = png(1, 1)
    badLength[11] = 14
    expect(sniffImage(badLength)).toBeUndefined()
    expect(sniffImage(jpegHeader(0, 10))).toBeUndefined()
  })

  it('walks JPEG markers: fill bytes, RST/TEM, DHT is not a frame, SOS/EOI stop', () => {
    const frame = jpegHeader(30, 40).subarray(20)
    const filled = new Uint8Array([0xff, 0xd8, 0xff, 0xff, 0xff, 0x01, 0xff, 0xd0, ...frame])
    expect(sniffImage(filled)).toMatchObject({ format: 'jpg', width: 30, height: 40 })
    const dht = new Uint8Array([0xff, 0xd8, 0xff, 0xc4, 0x00, 0x04, 0, 0, ...frame])
    expect(sniffImage(dht)).toMatchObject({ format: 'jpg', width: 30, height: 40 })
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, ...frame]))).toBeUndefined()
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0]))).toBeUndefined()
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0x00, 0xc0, 0, 0]))).toBeUndefined()
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0]))).toBeUndefined()
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x7f, 0xff, 0, 0]))).toBeUndefined()
    expect(
      sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 5, 8, 0, 1, 0, 1])),
    ).toBeUndefined()
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 2]))).toBeUndefined()
  })

  it('never throws and only reports positive sizes (fuzzed)', async () => {
    const prefixes = [new Uint8Array(), new Uint8Array([0xff, 0xd8]), png(1, 1).subarray(0, 16)]
    await fc.assert(
      fc.property(fc.constantFrom(...prefixes), fc.uint8Array({ maxLength: 200 }), (head, tail) => {
        const bytes = new Uint8Array([...head, ...tail])
        const info = sniffImage(bytes)
        if (info !== undefined) {
          expect(info.width).toBeGreaterThan(0)
          expect(info.height).toBeGreaterThan(0)
        }
      }),
      { numRuns: 2000 },
    )
  })
})

describe('inspectPng', () => {
  it('reads the structure and the exact inflated size, interlaced too', () => {
    expect(inspectPng(png(7, 9))).toMatchObject({ width: 7, height: 9, inflatedSize: 9 * (1 + 21) })
    // 16-bit grey with alpha: 4 bytes per pixel.
    expect(
      inspectPng(pngOf(chunk('IHDR', ihdr(3, 2, { depth: 16, colourType: 4 })), idat(1), IEND))
        ?.inflatedSize,
    ).toBe(2 * (1 + 12))
    // 1-bit grey packs 8 pixels a byte.
    expect(
      inspectPng(pngOf(chunk('IHDR', ihdr(9, 1, { depth: 1, colourType: 0 })), idat(1), IEND))
        ?.inflatedSize,
    ).toBe(3)
    // Adam7 on 1×1: only the first pass has a pixel.
    expect(
      inspectPng(pngOf(chunk('IHDR', ihdr(1, 1, { interlace: 1 })), idat(1), IEND))?.inflatedSize,
    ).toBe(4)
    // Adam7 on 8×8 RGB: the seven passes' rows add up.
    expect(
      inspectPng(pngOf(chunk('IHDR', ihdr(8, 8, { interlace: 1 })), idat(1), IEND))?.inflatedSize,
    ).toBe(1 * 4 + 1 * 4 + 1 * 7 + 2 * 7 + 2 * 13 + 4 * 13 + 4 * 25)
    const two = pngOf(
      chunk('IHDR', ihdr(1, 1)),
      idat(4),
      chunk('tEXt', Buffer.from('a\0b')),
      idat(0),
      IEND,
    )
    expect(inspectPng(two)?.data).toHaveLength(2)
  })

  it('refuses a second header, animation chunks, trailing bytes, no data, bad fields', () => {
    expect(inspectPng(twoHeaders(6000, 6000))).toBeUndefined()
    expect(sniffImage(twoHeaders(6000, 6000))).toBeUndefined()
    for (const type of ['acTL', 'fcTL', 'fdAT'])
      expect(
        inspectPng(pngOf(chunk('IHDR', ihdr(1, 1)), chunk(type, Buffer.alloc(8)), idat(4), IEND)),
      ).toBeUndefined()
    expect(inspectPng(Buffer.concat([png(1, 1), Buffer.from([0])]))).toBeUndefined()
    expect(inspectPng(Buffer.concat([png(1, 1), IEND]))).toBeUndefined()
    expect(inspectPng(pngOf(chunk('IHDR', ihdr(1, 1)), IEND))).toBeUndefined()
    expect(inspectPng(pngOf(chunk('IHDR', ihdr(1, 1)), idat(4)))).toBeUndefined()
    expect(
      inspectPng(
        pngOf(chunk('tEXt', Buffer.from('a\0b')), chunk('IHDR', ihdr(1, 1)), idat(4), IEND),
      ),
    ).toBeUndefined()
    for (const fields of [
      { colourType: 1 },
      { colourType: 2, depth: 4 },
      { colourType: 3, depth: 16 },
      { colourType: 6, depth: 1 },
      { interlace: 2 },
    ])
      expect(inspectPng(pngOf(chunk('IHDR', ihdr(1, 1, fields)), idat(4), IEND))).toBeUndefined()
    const compression = ihdr(1, 1)
    compression[10] = 1
    expect(inspectPng(pngOf(chunk('IHDR', compression), idat(4), IEND))).toBeUndefined()
    const filter = ihdr(1, 1)
    filter[11] = 1
    expect(inspectPng(pngOf(chunk('IHDR', filter), idat(4), IEND))).toBeUndefined()
    expect(inspectPng(jpegHeader(1, 1))).toBeUndefined()
  })
})

describe('pngDataFits', () => {
  it('accepts honest images and JPEGs', () => {
    expect(pngDataFits(png(40, 30))).toBe(true)
    expect(pngDataFits(jpegHeader(10, 10))).toBe(true)
  })

  it('refuses data that inflates past the header, corrupt data, and broken structure', () => {
    expect(pngDataFits(zlibBomb(8 * 1024 * 1024))).toBe(false)
    expect(
      pngDataFits(pngOf(chunk('IHDR', ihdr(1, 1)), chunk('IDAT', Buffer.from('not zlib')), IEND)),
    ).toBe(false)
    expect(pngDataFits(twoHeaders(100, 100))).toBe(false)
  })

  it('never throws (fuzzed)', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 120 }), (tail) => {
        const bytes = pngOf(chunk('IHDR', ihdr(2, 2)), chunk('IDAT', tail), IEND)
        expect(typeof pngDataFits(bytes)).toBe('boolean')
        expect(typeof pngDataFits(new Uint8Array([...PNG_SIGNATURE, ...tail]))).toBe('boolean')
      }),
      { numRuns: 500 },
    )
  })
})

describe('decodeDataImage', () => {
  it('decodes PNG and JPEG data URLs', () => {
    const bytes = png(2, 2)
    expect(decodeDataImage(dataUri(bytes), 10_000)).toEqual({
      ok: true,
      bytes: new Uint8Array(bytes),
    })
    expect(decodeDataImage(dataUri(bytes, 'image/jpeg'), 10_000).ok).toBe(true)
    expect(decodeDataImage(dataUri(bytes, 'image/jpg'), 10_000).ok).toBe(true)
  })

  it.each([
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:image/png,%89PNG',
    'data:image/png;charset=utf-8;base64,AAAA',
    'data:image/png;base64,AA AA',
    'data:image/png;base64,AAA',
    'data:image/png;base64,AA==AA==',
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/png;base64',
    `data:${'x'.repeat(40)},AAAA`,
  ])('refuses %j', (uri) => {
    expect(decodeDataImage(uri, 10_000)).toEqual({ ok: false, reason: 'format' })
  })

  it('refuses a too-large URL before decoding it, and exactly at the limit', () => {
    const big = `data:image/png;base64,${'A'.repeat(4_000_000)}`
    expect(decodeDataImage(big, 1000)).toEqual({ ok: false, reason: 'too_large' })
    const bytes = new Uint8Array(12)
    expect(decodeDataImage(dataUri(bytes), 12).ok).toBe(true)
    expect(decodeDataImage(dataUri(bytes), 11)).toEqual({ ok: false, reason: 'too_large' })
  })

  it('never throws (fuzzed)', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (text) => {
        const result = decodeDataImage(`data:image/png;base64,${text}`, 1000)
        if (result.ok) expect(result.bytes.length).toBeLessThanOrEqual(1000)
        decodeDataImage(text, 1000)
      }),
      { numRuns: 2000 },
    )
  })
})
