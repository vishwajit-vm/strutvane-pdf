/**
 * Rendering through the service with the real react-pdf driver: pages and bytes, limits, the
 * deadline, the slots, cancellation, drivers, and logs that never carry props.
 */
import { createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import { PdfDocument } from '../src/document.ts'
import type { PdfDriver } from '../src/driver.ts'
import { PdfError } from '../src/errors.ts'
import { Image, Link, Text, View } from '../src/primitives.ts'
import { LinesPdf, makeService, onePage, pdfText, png } from './helpers/fixtures.ts'

async function failure(work: Promise<unknown>): Promise<PdfError> {
  try {
    await work
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

const fakePdf = (pages = 1): PdfDriver => ({
  name: 'fake',
  async render() {
    return { bytes: new TextEncoder().encode('%PDF-1.7\n%%EOF'), pages }
  },
})

/** A driver that finishes when told to, and reports whether it saw an abort. */
function slowDriver(): PdfDriver & { finish: () => void; aborted: () => boolean } {
  let finish = (): void => undefined
  let sawAbort = false
  return {
    name: 'slow',
    finish: () => finish(),
    aborted: () => sawAbort,
    render(_document, { signal }) {
      signal.addEventListener('abort', () => {
        sawAbort = true
      })
      return new Promise((resolve) => {
        finish = () => resolve({ bytes: new TextEncoder().encode('%PDF-1.7'), pages: 1 })
      })
    },
  }
}

describe('render', () => {
  it('renders a real PDF with its page count', async () => {
    const { service } = makeService()
    const document = await service.render(LinesPdf, { lines: ['one', 'two', 'three'] })
    expect(document).toBeInstanceOf(PdfDocument)
    expect(document.pages).toBe(3)
    expect(document.size).toBe(document.bytes.byteLength)
    expect(pdfText(document.bytes).startsWith('%PDF-')).toBe(true)
    expect(pdfText(document.bytes)).toContain('%%EOF')
    const streamed = new Uint8Array(await new Response(document.stream()).arrayBuffer())
    expect(streamed).toEqual(document.bytes)
  })

  it('embeds images and safe links', async () => {
    const { service } = makeService()
    const document = await service.render(
      () =>
        onePage(
          h(Image, { src: png(8, 8), style: { width: 40 } }),
          h(Link, { src: 'https://example.com/invoices/42' }, h(Text, null, 'view online')),
        ),
      {},
    )
    const text = pdfText(document.bytes)
    expect(text).toContain('/Subtype /Image')
    expect(text).toContain('https://example.com/invoices/42')
  })

  it('enforces maxPages, maxBytes and per-render limits', async () => {
    const { service } = makeService({ limits: { maxPages: 2 } })
    const pages = await failure(service.render(LinesPdf, { lines: ['a', 'b', 'c'] }))
    expect(pages.code).toBe('pdf_too_large')
    expect(pages.message).toContain('limits.maxPages')
    const narrowed = await failure(
      service.render(LinesPdf, { lines: ['a', 'b'] }, { limits: { maxPages: 1 } }),
    )
    expect(narrowed.message).toContain('limits.maxPages')
    const widened = await failure(
      service.render(LinesPdf, { lines: ['a'] }, { limits: { maxPages: 3 } }),
    )
    expect(widened.code).toBe('pdf_invalid_config')
    const bytes = await failure(
      makeService({ limits: { maxBytes: 100 } }).service.render(LinesPdf, { lines: ['a'] }),
    )
    expect(bytes.message).toContain('limits.maxBytes')
  })

  it('re-checks what a driver returns', async () => {
    const { service } = makeService({ limits: { maxPages: 2, maxBytes: 1000 } })
    service.extend(fakePdf(3))
    expect(
      (await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'fake' }))).message,
    ).toContain('limits.maxPages')
    service.extend({
      name: 'huge',
      async render() {
        return { bytes: new Uint8Array(2000).fill(0x25), pages: 1 }
      },
    })
    const notPdf = await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'huge' }))
    expect(notPdf.code).toBe('pdf_render_failed')
    service.extend({
      name: 'big',
      async render() {
        const bytes = new Uint8Array(2000)
        bytes.set(new TextEncoder().encode('%PDF-'))
        return { bytes, pages: 1 }
      },
    })
    expect(
      (await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'big' }))).message,
    ).toContain('limits.maxBytes')
    service.extend({
      name: 'zero',
      async render() {
        return { bytes: new TextEncoder().encode('%PDF-1.7'), pages: 0 }
      },
    })
    expect(
      (await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'zero' }))).code,
    ).toBe('pdf_render_failed')
  })

  it('manages drivers', async () => {
    const { service } = makeService({ driver: 'fake' })
    expect((await failure(service.render(LinesPdf, { lines: ['a'] }))).code).toBe(
      'pdf_invalid_config',
    )
    service.extend(fakePdf())
    expect(service.drivers()).toEqual(['react-pdf', 'fake'])
    expect((await service.render(LinesPdf, { lines: ['a'] })).pages).toBe(1)
    expect(() => service.extend(fakePdf())).toThrow(PdfError)
    expect(() => service.extend({ ...fakePdf(), name: 'react-pdf' })).toThrow(PdfError)
    expect(() => service.extend({ ...fakePdf(), name: 'Bad Name' })).toThrow(PdfError)
    expect(
      (await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'missing' }))).message,
    ).toContain('missing')
  })

  it('times out, and keeps the slot until the driver really stops', async () => {
    const { service } = makeService({ limits: { timeoutMs: 50, maxConcurrent: 1, maxQueued: 1 } })
    const driver = slowDriver()
    service.extend(driver)
    // The next render uses a driver that answers at once: a real render under a 50 ms deadline
    // would depend on how busy the machine is.
    service.extend(fakePdf())
    const error = await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'slow' }))
    expect(error.code).toBe('pdf_timeout')
    expect(driver.aborted()).toBe(true)
    expect(service.load.running).toBe(1)
    const next = service.render(LinesPdf, { lines: ['a'] }, { driver: 'fake' })
    expect(service.load).toEqual({ running: 1, waiting: 1 })
    driver.finish()
    expect((await next).pages).toBe(1)
    expect(service.load).toEqual({ running: 0, waiting: 0 })
  })

  it('caps concurrency and queues up to maxQueued', async () => {
    const { service } = makeService({ limits: { maxConcurrent: 1, maxQueued: 1 } })
    const driver = slowDriver()
    service.extend(driver)
    service.extend(fakePdf())
    const first = service.render(LinesPdf, { lines: ['a'] }, { driver: 'slow' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const second = service.render(LinesPdf, { lines: ['a'] }, { driver: 'fake' })
    expect(service.load).toEqual({ running: 1, waiting: 1 })
    const busy = await failure(service.render(LinesPdf, { lines: ['a'] }, { driver: 'fake' }))
    expect(busy.code).toBe('pdf_busy')
    expect(busy.headers).toEqual({ 'retry-after': '5' })
    driver.finish()
    expect((await first).pages).toBe(1)
    expect((await second).pages).toBe(1)
  })

  it('stops on the caller’s signal', async () => {
    const { service } = makeService()
    const driver = slowDriver()
    service.extend(driver)
    const controller = new AbortController()
    const work = service.render(
      LinesPdf,
      { lines: ['a'] },
      { driver: 'slow', signal: controller.signal },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort(new Error('client went away'))
    await expect(work).rejects.toThrow('client went away')
    driver.finish()
    await expect(
      service.render(LinesPdf, { lines: ['a'] }, { signal: AbortSignal.abort(new Error('early')) }),
    ).rejects.toThrow('early')
  })

  it('turns a react-pdf failure into pdf_render_failed', async () => {
    const { service } = makeService()
    const error = await failure(
      service.render(() => onePage(h(Text, { style: { fontFamily: 'Not Registered' } }, 'x')), {}),
    )
    expect(error.code).toBe('pdf_render_failed')
  })

  it('logs the template name, never its props', async () => {
    const { service, logger } = makeService({ limits: { maxPages: 1 } })
    const secret = 'IBAN GB33BUKB20201555555555'
    await service.render(LinesPdf, { lines: [secret] })
    await failure(service.render(LinesPdf, { lines: [secret, secret] }))
    const Boom = (_: { card: string }) => {
      throw new Error(secret)
    }
    await failure(service.render(Boom, { card: secret }))
    expect(logger.entries.map((entry) => entry.message)).toEqual([
      'pdf: rendered',
      'pdf: render failed',
      'pdf: render failed',
    ])
    expect(logger.entries[0]?.fields).toMatchObject({ template: 'LinesPdf', pages: 1 })
    expect(logger.entries[1]?.fields).toMatchObject({ code: 'pdf_too_large' })
    expect(logger.entries[2]?.fields).toMatchObject({
      template: 'Boom',
      code: 'pdf_template_failed',
    })
    expect(JSON.stringify(logger.entries)).not.toContain(secret)
    service.extend({
      name: 'odd',
      async render() {
        throw new TypeError('odd')
      },
    })
    await expect(service.render(LinesPdf, { lines: ['a'] }, { driver: 'odd' })).rejects.toThrow(
      'odd',
    )
    expect(logger.entries.at(-1)?.fields).toMatchObject({ code: 'unexpected' })
    expect(logger.entries.at(-1)?.fields).not.toHaveProperty('error')
  })

  it('logs the renderer error type of a render failure, never its message', async () => {
    const { service, logger } = makeService()
    const secret = 'customer Jane Roe, IBAN GB33BUKB20201555555555'
    const failing = (name: string, error: PdfError): PdfDriver => ({
      name,
      async render() {
        throw error
      },
    })
    service.extend(
      failing(
        'reported',
        new PdfError('pdf_render_failed', {
          detail: 'renderer_failed',
          params: { error: 'RangeError' },
        }),
      ),
    )
    service.extend(
      failing(
        'caused',
        new PdfError('pdf_render_failed', {
          detail: 'worker_failed',
          cause: new SyntaxError(secret),
        }),
      ),
    )
    service.extend(failing('plain', new PdfError('pdf_render_failed')))
    service.extend(failing('other', new PdfError('pdf_timeout')))
    for (const driver of ['reported', 'caused', 'plain', 'other'])
      await failure(service.render(LinesPdf, { lines: ['a'] }, { driver }))
    const fields = logger.entries
      .filter((entry) => entry.message === 'pdf: render failed')
      .map((entry) => entry.fields)
    expect(fields[0]).toMatchObject({ code: 'pdf_render_failed', error: 'RangeError' })
    expect(fields[1]).toMatchObject({ code: 'pdf_render_failed', error: 'SyntaxError' })
    expect(fields[2]).not.toHaveProperty('error')
    expect(fields[3]).toMatchObject({ code: 'pdf_timeout' })
    expect(fields[3]).not.toHaveProperty('error')
    expect(JSON.stringify(logger.entries)).not.toContain('Jane')
  })

  it('answers downloads', async () => {
    const { service } = makeService()
    const response = await service.download(LinesPdf, { lines: ['a'] }, { filename: 'Lines' })
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toContain('filename="Lines.pdf"')
    const document = await service.render(() => onePage(h(View, null, h(Text, null, 'x'))), {})
    expect(service.response(document, { filename: 'x.pdf' }).headers.get('content-length')).toBe(
      String(document.size),
    )
    expect(service.settings.driver).toBe('react-pdf')
  })
})
