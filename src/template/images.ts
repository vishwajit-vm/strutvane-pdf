/**
 * Image checks (RFC-0032 §4): the only images a document may contain are PNG and JPEG bytes the
 * app passes in, and their declared pixel size is read from the header and capped **before**
 * anything decodes them. A 20 KB PNG can declare 100,000 × 100,000 pixels; pdfkit would inflate
 * it (for transparency) into tens of gigabytes.
 *
 * These are small, strict parsers that never trust a length field past the buffer's end; they
 * are fuzzed in `test/images.test.ts`.
 *
 * @module
 */

/**
 * What the header says about an image.
 *
 * @example
 * sniffImage(bytes) // { format: 'png', width: 120, height: 40 }
 */
export interface ImageInfo {
  readonly format: 'png' | 'jpg'
  readonly width: number
  readonly height: number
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

/** PNG: the first chunk must be `IHDR` (13 bytes), whose first 8 bytes are width and height. */
function png(bytes: Uint8Array): ImageInfo | undefined {
  if (bytes.length < 33) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint32(8)
  const type = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0)
  if (length !== 13 || type !== 'IHDR') return undefined
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  // The PNG spec caps each side at 2^31 - 1.
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) return undefined
  return { format: 'png', width, height }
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
      return { format: 'jpg', width, height }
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
