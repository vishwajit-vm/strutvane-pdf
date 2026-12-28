/**
 * Image checks (RFC-0032 §4): the only images a document may contain are PNG and JPEG bytes the
 * app passes in, and their declared pixel size is read from the header and capped **before**
 * anything decodes them. A 20 KB PNG can declare 100,000 × 100,000 pixels; pdfkit would inflate
 * it (for transparency) into tens of gigabytes.
 *
 * A PNG's header alone is not enough: the decoder react-pdf uses (png-js) reads every `IHDR`
 * chunk and keeps the last, and inflates the image data with no output limit. So a PNG is walked
 * chunk by chunk ({@link inspectPng}: exactly one `IHDR`, first; no animation chunks; nothing
 * after `IEND`), and before a render its data is inflated with a cap at the size the header
 * implies ({@link pngDataFits}), so what is decoded is what was counted.
 *
 * These are small, strict parsers that never trust a length field past the buffer's end; they
 * are fuzzed in `test/images.test.ts`.
 *
 * @module
 */
import { inflateSync } from 'node:zlib'

/**
 * What the header says about an image.
 *
 * @example
 * sniffImage(bytes) // { format: 'png', width: 120, height: 40, decodedBytes: 14_440 }
 */
export interface ImageInfo {
  readonly format: 'png' | 'jpg'
  readonly width: number
  readonly height: number
  /**
   * Bytes the renderer holds once it decodes the image: a PNG's inflated data (from its
   * header), a JPEG's own size (embedded as is, never decoded).
   */
  readonly decodedBytes: number
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/**
 * Read an image's format and declared size, or `undefined` when the bytes are not a PNG or JPEG
 * with a readable size (or the size is zero).
 *
 * @example
 * sniffImage(readFileSync('logo.png'))?.format // 'png'
 */
export function sniffImage(bytes: Uint8Array): ImageInfo | undefined {
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return png(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes)
  return undefined
}

function png(bytes: Uint8Array): ImageInfo | undefined {
  const info = inspectPng(bytes)
  return info === undefined
    ? undefined
    : { format: 'png', width: info.width, height: info.height, decodedBytes: info.inflatedSize }
}

/**
 * A PNG's structure, as {@link inspectPng} reads it.
 *
 * @example
 * inspectPng(bytes)?.inflatedSize // 12_040
 */
export interface PngStructure {
  readonly width: number
  readonly height: number
  /** The image data (`IDAT` chunks, in order). */
  readonly data: readonly Uint8Array[]
  /** The exact size the data must inflate to, from the header (filter bytes included). */
  readonly inflatedSize: number
}

/** Channels per pixel by colour type, with the bit depths each allows. */
const COLOUR_TYPES: ReadonlyMap<number, { channels: number; depths: readonly number[] }> = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }],
  [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }],
  [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
])

/** Animated PNG chunks: frames with their own sizes and data, which the header doesn't cover. */
const REFUSED_CHUNKS: ReadonlySet<string> = new Set(['acTL', 'fcTL', 'fdAT'])

/** Adam7 passes: [x start, y start, x step, y step]. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const

/**
 * Walk a PNG's chunks strictly: the signature, then exactly one `IHDR` (first, 13 bytes, a valid
 * colour type / bit depth / method combination), at least one `IDAT`, no animation chunks, and
 * `IEND` as the very last bytes. `undefined` for anything else.
 *
 * @example
 * inspectPng(readFileSync('logo.png'))?.width // 120
 */
export function inspectPng(bytes: Uint8Array): PngStructure | undefined {
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const data: Uint8Array[] = []
  let header:
    | { width: number; height: number; bitsPerPixel: number; interlaced: boolean }
    | undefined
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    )
    const start = offset + 8
    const end = start + length
    if (end + 4 > bytes.length) return undefined
    if (header === undefined) {
      if (type !== 'IHDR' || length !== 13) return undefined
      header = ihdr(view, start)
      if (header === undefined) return undefined
    } else if (type === 'IHDR' || REFUSED_CHUNKS.has(type)) return undefined
    else if (type === 'IDAT') data.push(bytes.subarray(start, end))
    else if (type === 'IEND') {
      if (end + 4 !== bytes.length || data.length === 0) return undefined
      return {
        width: header.width,
        height: header.height,
        data,
        inflatedSize: inflatedSize(header),
      }
    }
    offset = end + 4
  }
  return undefined
}

function ihdr(
  view: DataView,
  at: number,
): { width: number; height: number; bitsPerPixel: number; interlaced: boolean } | undefined {
  const width = view.getUint32(at)
  const height = view.getUint32(at + 4)
  const depth = view.getUint8(at + 8)
  const colour = COLOUR_TYPES.get(view.getUint8(at + 9))
  const [compression, filter, interlace] = [
    view.getUint8(at + 10),
    view.getUint8(at + 11),
    view.getUint8(at + 12),
  ]
  // The PNG spec caps each side at 2^31 - 1.
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) return undefined
  if (colour === undefined || !colour.depths.includes(depth)) return undefined
  if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) return undefined
  return { width, height, bitsPerPixel: colour.channels * depth, interlaced: interlace === 1 }
}

/** Bytes of inflated data: per scanline, one filter byte plus the packed pixels. */
function inflatedSize(header: {
  width: number
  height: number
  bitsPerPixel: number
  interlaced: boolean
}): number {
  const rows = (width: number, height: number): number =>
    width === 0 || height === 0 ? 0 : height * (1 + Math.ceil((width * header.bitsPerPixel) / 8))
  if (!header.interlaced) return rows(header.width, header.height)
  let total = 0
  for (const [x, y, dx, dy] of ADAM7)
    total += rows(Math.ceil((header.width - x) / dx), Math.ceil((header.height - y) / dy))
  return total
}

/**
 * Does a PNG's image data inflate to no more than its header implies? Inflating stops at that
 * size, so a "zlib bomb" (a few kilobytes that inflate to gigabytes) costs at most what an honest
 * image of the same header would. A JPEG (embedded as is, never decoded) always fits.
 *
 * @example
 * pngDataFits(bytes) // false for a 1×1 PNG whose data inflates to 400 MiB
 */
export function pngDataFits(bytes: Uint8Array): boolean {
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return true
  const structure = inspectPng(bytes)
  if (structure === undefined) return false
  try {
    inflateSync(Buffer.concat(structure.data), {
      maxOutputLength: Math.max(1, structure.inflatedSize),
    })
    return true
  } catch {
    // Too large (ERR_BUFFER_TOO_LARGE) or corrupt: either way, not rendered.
    return false
  }
}

/**
 * JPEG: walk the marker segments to the first start-of-frame (`SOF0`–`SOF15`, except `DHT`
 * `0xC4`, `JPG` `0xC8` and `DAC` `0xCC`), whose payload holds height then width. Stops at the
 * start of scan (`SOS`): a frame header after it is not one a decoder would use.
 */
function jpeg(bytes: Uint8Array): ImageInfo | undefined {
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined
    const marker = bytes[offset + 1] ?? 0
    // Fill bytes (0xFF 0xFF…) may pad between segments.
    if (marker === 0xff) {
      offset += 1
      continue
    }
    // Markers without a length: TEM and RST0–RST7.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return undefined
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)
    if (length < 2 || offset + 2 + length > bytes.length) return undefined
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isFrame) {
      if (length < 7) return undefined
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0)
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0)
      if (width === 0 || height === 0) return undefined
      return { format: 'jpg', width, height, decodedBytes: bytes.byteLength }
    }
    offset += 2 + length
  }
  return undefined
}

/** `data:image/png;base64,…` (or `image/jpeg`, `image/jpg`), exactly; base64 only. */
const DATA_URI = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/]*={0,2})$/

/**
 * The outcome of reading a `data:` image URL.
 *
 * @example
 * const result: DataUriResult = decodeDataImage(uri, 5_000_000)
 */
export type DataUriResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: 'format' | 'too_large' }

/**
 * Decode a `data:image/png|jpeg;base64,` URL, refusing anything else (other media types,
 * parameters, percent-encoding, whitespace) and refusing to decode one whose bytes would pass
 * `maxBytes` (checked on the text length first, so a huge string is never decoded).
 *
 * @example
 * decodeDataImage('data:image/png;base64,iVBORw0KGgo…', 5_000_000)
 */
export function decodeDataImage(uri: string, maxBytes: number): DataUriResult {
  // Base64 is 4 characters per 3 bytes; check before the regular expression scans it all.
  const prefix = uri.indexOf(',')
  if (prefix === -1 || prefix > 32) return { ok: false, reason: 'format' }
  if (Math.floor(((uri.length - prefix - 1) * 3) / 4) > maxBytes + 2)
    return { ok: false, reason: 'too_large' }
  const match = DATA_URI.exec(uri)
  const data = match?.[2]
  if (data === undefined || data.length % 4 !== 0) return { ok: false, reason: 'format' }
  const bytes = new Uint8Array(Buffer.from(data, 'base64'))
  if (bytes.length > maxBytes) return { ok: false, reason: 'too_large' }
  return { ok: true, bytes }
}
