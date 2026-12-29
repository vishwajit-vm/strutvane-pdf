/**
 * The download helper: headers, and the file name in Content-Disposition (fuzzed: never a control
 * character, a quote or a non-ASCII byte in the header; the UTF-8 name round-trips).
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PdfDocument } from '../src/document.ts'
import { contentDisposition, pdfResponse } from '../src/http.ts'

const PDF = new TextEncoder().encode('%PDF-1.3\n%%EOF')

describe('pdfResponse', () => {
  it('sets the PDF headers', async () => {
    const response = pdfResponse(new PdfDocument(PDF, 1), { filename: 'Invoice 42.pdf' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-length')).toBe(String(PDF.byteLength))
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="Invoice 42.pdf"; filename*=UTF-8''Invoice%2042.pdf`,
    )
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF)
  })

  it('serves inline and privately cached when asked, from raw bytes', () => {
    const response = pdfResponse(PDF, { filename: 'r', inline: true, cache: 'private' })
    expect(
      response.headers.get('content-disposition')?.startsWith('inline; filename="r.pdf"'),
    ).toBe(true)
    expect(response.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate')
  })

  it('copies the bytes', async () => {
    const bytes = new Uint8Array(PDF)
    const response = pdfResponse(bytes, { filename: 'a.pdf' })
    bytes.fill(0)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF)
  })
})

describe('contentDisposition', () => {
  it.each([
    ['Report', 'Report.pdf'],
    ['Q1.final', 'Q1.final.pdf'],
    ['report.html', 'report.html.pdf'],
    ['scan.PDF', 'scan.PDF'],
    ['a\uD800b.pdf', null],
    ['\uDFFF', null],
    ['a"b.pdf', 'a_b.pdf'],
    ['a\\b;c%d.pdf', null],
    ['Invoice — März.pdf', 'Invoice _ M_rz.pdf'],
    ['../../etc/passwd', null],
    ['evil\r\nSet-Cookie: a=b.pdf', null],
    ['\u202Efdp.exe', null],
  ])('makes %j safe', (input, ascii) => {
    const value = contentDisposition(input)
    expect(value).toMatch(/^[\x20-\x7e]+$/)
    expect(value).not.toMatch(/[\r\n]/)
    if (ascii !== null) expect(value).toContain(`filename="${ascii}"`)
    expect(value).not.toContain('\u202E')
    expect(value).not.toMatch(/filename="[^"]*[/\\][^"]*"/)
  })

  it('percent-encodes the characters RFC 8187 leaves out of attr-char', () => {
    expect(contentDisposition("It's (draft)*.pdf")).toBe(
      `attachment; filename="It's (draft)*.pdf"; filename*=UTF-8''It%27s%20%28draft%29%2A.pdf`,
    )
  })

  it('never breaks the header (fuzzed)', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), fc.boolean(), (name, inline) => {
        const value = contentDisposition(name, inline)
        expect(value).toMatch(/^[\x20-\x7e]+$/)
        const match = /^(attachment|inline); filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(
          value,
        )
        expect(match).not.toBeNull()
        const ascii = match?.[2] ?? ''
        expect(ascii).not.toMatch(/["\\%;]/)
        expect(() => decodeURIComponent(match?.[3] ?? '')).not.toThrow()
        expect(new Headers({ 'content-disposition': value }).get('content-disposition')).toBe(value)
      }),
      { numRuns: 2000 },
    )
  })
})
