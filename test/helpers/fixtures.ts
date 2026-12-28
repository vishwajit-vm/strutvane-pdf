/**
 * Shared test fixtures: a memory logger, a PDF service on memory disks, real PNG and JPEG bytes
 * built in code (no binary files in the repo), and small templates.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { createMemoryDisk, createStorageManager, type StorageManager } from '@strutvane/framework'
import type { LogFields, Logger, LogLevel } from '@strutvane/framework/contracts'
import { createElement as h, type ReactNode } from 'react'
import { afterEach } from 'vitest'
import { Document, Page, Text } from '../../src/primitives.ts'
import { PdfService, type PdfServiceOptions, type QueueAccess } from '../../src/service.ts'
import { resolveSettings } from '../../src/settings.ts'

/** A logger that keeps every entry. */
export class MemoryLogger implements Logger {
  readonly entries: { level: LogLevel; message: string; fields: LogFields | undefined }[] = []
  trace(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'trace', message, fields })
  }
  debug(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'debug', message, fields })
  }
  info(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'info', message, fields })
  }
  warn(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'error', message, fields })
  }
  fatal(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'fatal', message, fields })
  }
  child(): Logger {
    return this
  }
  isLevelEnabled(): boolean {
    return true
  }
  flush(): Promise<void> {
    return Promise.resolve()
  }
}

/** What {@link makeService} returns. */
export interface Harness {
  readonly service: PdfService
  readonly storage: StorageManager
  readonly logger: MemoryLogger
}

/**
 * A service on two memory disks (`local`, the default, and `other`).
 *
 * @example
 * const { service } = makeService({ limits: { maxPages: 2 } })
 */
export function makeService(
  config: unknown = {},
  queue?: () => QueueAccess | undefined,
  extra: Partial<Pick<PdfServiceOptions, 'driver'>> = {},
): Harness {
  const storage = createStorageManager({
    default: 'local',
    disks: [createMemoryDisk({ name: 'local' }), createMemoryDisk({ name: 'other' })],
  })
  const logger = new MemoryLogger()
  const options: PdfServiceOptions = {
    settings: resolveSettings(config),
    storage: () => storage,
    logger: () => logger,
    queue: queue ?? (() => undefined),
    ...extra,
  }
  return { service: new PdfService(options), storage, logger }
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A temporary directory removed after the test. */
export function tempDir(prefix = 'pdf-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * One PNG chunk (length, type, data, CRC).
 *
 * @example
 * chunk('IEND', new Uint8Array())
 */
export function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/**
 * A real, decodable RGB PNG of the given size (grey pixels).
 *
 * @example
 * png(2, 2)
 */
export function png(width = 2, height = 2, declared?: { width: number; height: number }): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(declared?.width ?? width, 0)
  ihdr.writeUInt32BE(declared?.height ?? height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height, 0x80)
  for (let y = 0; y < height; y += 1) raw[y * (width * 3 + 1)] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ])
}

/** The PNG signature. */
export const PNG_SIGNATURE: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * An IHDR chunk's 13 bytes.
 *
 * @example
 * ihdr(1, 1, { colourType: 6 })
 */
export function ihdr(
  width: number,
  height: number,
  {
    depth = 8,
    colourType = 2,
    interlace = 0,
  }: { depth?: number; colourType?: number; interlace?: number } = {},
): Buffer {
  const data = Buffer.alloc(13)
  data.writeUInt32BE(width, 0)
  data.writeUInt32BE(height, 4)
  data[8] = depth
  data[9] = colourType
  data[12] = interlace
  return data
}

/**
 * A 1×1 RGBA PNG whose data inflates to `inflated` bytes: a "zlib bomb" (tiny file, huge
 * output) for the inflate-cap tests.
 *
 * @example
 * zlibBomb(64 * 1024 * 1024)
 */
export function zlibBomb(inflated: number): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr(1, 1, { colourType: 6 })),
    chunk('IDAT', deflateSync(Buffer.alloc(inflated), { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ])
}

/**
 * A PNG whose first IHDR says 1×1 and a second says `width`×`height` (the decoder keeps the
 * last one).
 *
 * @example
 * twoHeaders(6000, 6000)
 */
export function twoHeaders(width: number, height: number): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr(1, 1, { colourType: 6 })),
    chunk('IHDR', ihdr(width, height, { colourType: 6 })),
    chunk('IDAT', deflateSync(Buffer.alloc(5))),
    chunk('IEND', new Uint8Array()),
  ])
}

/**
 * JPEG header bytes: SOI, an APP0 segment, a SOF0 frame with the given size, SOS and EOI. Enough
 * for the sniffer (and for markers-only parsers); not a decodable picture.
 *
 * @example
 * jpegHeader(640, 480)
 */
export function jpegHeader(width: number, height: number, sof = 0xc0): Buffer {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const frame = [
    0xff,
    sof,
    0x00,
    0x0b,
    8,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    1,
    1,
    0x11,
    0,
  ]
  return Buffer.from([0xff, 0xd8, ...app0, ...frame, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])
}

/** A data: URI for bytes. */
export function dataUri(bytes: Uint8Array, mime = 'image/png'): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

/** One page with the given content. */
export function onePage(...children: ReactNode[]): ReactNode {
  return h(Document, null, h(Page, { size: 'A4' }, ...children))
}

/** A template: one page per line, each with its text. */
export function LinesPdf({ lines }: { readonly lines: readonly string[] }): ReactNode {
  return h(
    Document,
    null,
    lines.map((line, index) => h(Page, { key: String(index), size: 'A6' }, h(Text, null, line))),
  )
}

/** The text of a PDF's bytes, for checks on what it contains. */
export function pdfText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1')
}

/**
 * The file's object syntax only: stream bodies and literal strings removed (honouring `\\`
 * escapes and nested parentheses), so what remains is what a viewer acts on. A hostile string
 * that was written safely disappears; one that broke out of its string stays visible.
 */
export function pdfSyntax(bytes: Uint8Array): string {
  const text = pdfText(bytes).replace(/stream\r?\n[\s\S]*?endstream/g, 'stream endstream')
  let out = ''
  let depth = 0
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (depth === 0) {
      if (char === '(') depth = 1
      else out += char
    } else if (char === '\\') i += 1
    else if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) out += '()'
    }
  }
  return out
}
