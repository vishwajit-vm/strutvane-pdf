/**
 * Page numbers: a format string (checked like any prop) instead of a render callback, filled in
 * per page by the renderer.
 */
import { createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import { formatPageNumber, PageNumber } from '../src/page-number.ts'
import { Document, Page, Text } from '../src/primitives.ts'
import { makeService } from './helpers/fixtures.ts'

describe('PageNumber', () => {
  it('fills in the placeholders, leaving unknown ones and missing values empty', () => {
    expect(
      formatPageNumber('Page {pageNumber} of {totalPages}', { pageNumber: 2, totalPages: 5 }),
    ).toBe('Page 2 of 5')
    expect(formatPageNumber('{subPageNumber}/{subPageTotalPages}', { subPageNumber: 1 })).toBe('1/')
    expect(formatPageNumber('{constructor} {__proto__}', { pageNumber: 1 })).toBe(
      '{constructor} {__proto__}',
    )
  })

  it('is a fixed Text with a format, styled when asked', () => {
    expect(PageNumber({ format: '{pageNumber}' }).props).toEqual({
      pageNumberFormat: '{pageNumber}',
      fixed: true,
    })
    expect(PageNumber({ format: 'x', fixed: false, style: { fontSize: 8 } }).props).toEqual({
      pageNumberFormat: 'x',
      fixed: false,
      style: { fontSize: 8 },
    })
  })

  it('renders on every page', async () => {
    const { service } = makeService()
    const document = await service.render(
      () =>
        h(
          Document,
          null,
          h(
            Page,
            null,
            h(PageNumber, { format: 'Page {pageNumber} of {totalPages}' }),
            ...Array.from({ length: 120 }, (_, i) => h(Text, { key: i }, `line ${i}`)),
          ),
        ),
      {},
    )
    expect(document.pages).toBeGreaterThan(1)
  })
})
