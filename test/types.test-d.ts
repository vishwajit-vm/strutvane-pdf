/**
 * Type-level tests: misuse of the public API fails to compile.
 */
import { describe, expectTypeOf, it } from 'vitest'
import type { PdfDocument } from '../src/document.ts'
import type { PdfDriver } from '../src/driver.ts'
import { PdfError, type PdfErrorCode } from '../src/errors.ts'
import type { PdfResponseOptions } from '../src/http.ts'
import type { PdfLimits } from '../src/limits.ts'
import type { PdfService, PdfTemplate, RenderOptions, StoreTarget } from '../src/service.ts'

declare const service: PdfService
declare const Invoice: PdfTemplate<{ readonly number: string }>

describe('public types', () => {
  it('codes are a closed union', () => {
    // @ts-expect-error: not an error code
    const bad = new PdfError('pdf_whatever')
    expectTypeOf(bad.code).toEqualTypeOf<PdfErrorCode>()
  })

  it('props are checked against the template', () => {
    expectTypeOf(service.render(Invoice, { number: 'INV-1' })).toEqualTypeOf<Promise<PdfDocument>>()
    // @ts-expect-error: missing prop
    void service.render(Invoice, {})
    // @ts-expect-error: wrong prop type
    void service.render(Invoice, { number: 1 })
  })

  it('limits, targets and responses are typed', () => {
    // @ts-expect-error: unknown limit
    const limits: Partial<PdfLimits> = { maxSheep: 1 }
    void limits
    // @ts-expect-error: visibility is private or public
    const target: StoreTarget = { key: 'a.pdf', visibility: 'world' }
    void target
    // @ts-expect-error: filename is required
    const response: PdfResponseOptions = { inline: true }
    void response
    // @ts-expect-error: cache is no-store or private
    const cached: PdfResponseOptions = { filename: 'a', cache: 'public' }
    void cached
    expectTypeOf<RenderOptions['signal']>().toEqualTypeOf<AbortSignal | undefined>()
  })

  it('drivers return bytes and pages', () => {
    // @ts-expect-error: a driver must return pages
    const driver: PdfDriver = { name: 'x', render: async () => ({ bytes: new Uint8Array() }) }
    void driver
  })
})
