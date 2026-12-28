/**
 * The error model: codes with statuses, texts from the `pdf.*` catalog (English by default, the
 * app's catalog and locale when given), RFC 9457 bodies, issue messages, the framework registry.
 */
import {
  createErrorRegistry,
  createMessages,
  defineMessages,
  StrutvaneError,
} from '@strutvane/framework/core'
import { describe, expect, it } from 'vitest'
import {
  bytesError,
  isPdfError,
  isPdfErrorCode,
  issue,
  MAX_ISSUES,
  PDF_ERROR_STATUS,
  PdfError,
  type PdfErrorCode,
  pagesError,
  problemResponse,
  refused,
  registerPdfErrors,
} from '../src/errors.ts'
import { PDF_MESSAGES, type PdfIssueCode, pdfText } from '../src/messages.ts'

const CODES = Object.keys(PDF_ERROR_STATUS) as PdfErrorCode[]

describe('PdfError', () => {
  it('carries the status, and the title and hint from the catalog; is a StrutvaneError', () => {
    for (const code of CODES) {
      const error = new PdfError(code)
      const short = code.slice('pdf_'.length)
      expect(error).toBeInstanceOf(StrutvaneError)
      expect(isPdfError(error)).toBe(true)
      expect(isPdfErrorCode(code)).toBe(true)
      expect(error.code).toBe(code)
      expect(error.status).toBe(PDF_ERROR_STATUS[code])
      expect(error.detailKey).toBe(`pdf.${short}.title`)
      expect(error.hintKey).toBe(`pdf.${short}.hint`)
      expect(error.message).toBe(pdfText(`pdf.${short}.title`))
      expect(error.hint).toBe(pdfText(`pdf.${short}.hint`))
      expect(error.message).not.toBe(`pdf.${short}.title`)
      expect(code).toMatch(/^pdf_[a-z_]+$/)
    }
    expect(isPdfError(new Error('x'))).toBe(false)
    expect(isPdfErrorCode('pdf_nope')).toBe(false)
    expect(isPdfErrorCode(1)).toBe(false)
  })

  it('renders a detail and a hint of its own with params, and keeps a cause', () => {
    const cause = new Error('inner')
    const error = new PdfError('pdf_render_failed', {
      detail: 'renderer_version',
      hint: 'renderer_version',
      params: { name: 'pdfkit', found: '9.9.9', expected: '0.21.0' },
      cause,
    })
    expect(error.cause).toBe(cause)
    expect(error.message).toBe(
      'pdfkit 9.9.9 is installed, but @strutvane/pdf was checked against 0.21.0.',
    )
    expect(error.hint).toContain('npm ls pdfkit')
    expect(error.params).toEqual({ name: 'pdfkit', found: '9.9.9', expected: '0.21.0' })
    expect(new PdfError('pdf_timeout').cause).toBeUndefined()
  })

  it('renders an RFC 9457 body, issues only when there are some', () => {
    expect(new PdfError('pdf_too_large').toProblem()).toEqual({
      type: 'about:blank',
      title: PDF_MESSAGES['pdf.too_large.title'],
      status: 413,
      code: 'pdf_too_large',
      detail: PDF_MESSAGES['pdf.too_large.title'],
      hint: PDF_MESSAGES['pdf.too_large.hint'],
    })
    const many = Array.from({ length: MAX_ISSUES + 5 }, () => issue(['Image'], 'remote_image'))
    const error = refused(many)
    expect(error.code).toBe('pdf_content_refused')
    expect(error.status).toBe(422)
    expect(error.issues).toHaveLength(MAX_ISSUES)
    expect(error.toProblem().issues).toHaveLength(MAX_ISSUES)
  })

  it('renders every text from the app catalog in the request locale, falling back to English', () => {
    const messages = createMessages({
      package: [
        defineMessages('pt', {
          'pdf.too_large.title': 'O documento é grande demais',
          'pdf.too_large.hint': 'Divida o documento.',
          'pdf.detail.pages': 'O documento tem mais de {max} páginas.',
          'pdf.issue.image_too_large': 'Uma imagem pode ter no máximo {max} bytes.',
        }),
      ],
    })
    const body = pagesError(500).toProblem({ messages, locale: 'pt-BR' })
    expect(body).toMatchObject({
      title: 'O documento é grande demais',
      detail: 'O documento tem mais de 500 páginas.',
      hint: 'Divida o documento.',
    })
    const english = pagesError(500).toProblem({ messages, locale: 'en' })
    expect(english.detail).toBe('The document has more than 500 pages (limits.maxPages).')
    const issues = refused([
      issue(['Image'], 'image_too_large', { max: 10 }),
      issue(['Image'], 'remote_image'),
    ]).toProblem({ messages, locale: 'pt' }).issues
    expect(issues?.map((one) => one.message)).toEqual([
      'Uma imagem pode ter no máximo 10 bytes.',
      PDF_MESSAGES['pdf.issue.remote_image'],
    ])
    // A catalog without the key, or no catalog at all: the English text.
    expect(pagesError(1).toProblem({ messages: createMessages() }).detail).toContain('1 pages')
  })

  it('keeps a server error’s specific detail and hint for the operator unless verbose', () => {
    const error = new PdfError('pdf_render_failed', {
      detail: 'renderer_version',
      hint: 'renderer_version',
      params: { name: 'pdfkit', found: '9.9.9', expected: '0.21.0' },
    })
    const body = error.toProblem()
    expect(body.detail).toBe(PDF_MESSAGES['pdf.render_failed.title'])
    expect(body.hint).toBe(PDF_MESSAGES['pdf.render_failed.hint'])
    expect(JSON.stringify(body)).not.toContain('pdfkit')
    expect(error.message).toContain('pdfkit 9.9.9')
    const verbose = error.toProblem({ verbose: true })
    expect(verbose.detail).toContain('pdfkit 9.9.9')
    expect(verbose.hint).toContain('npm ls pdfkit')
    // 503s and client errors keep their detail: it says what to change.
    expect(
      new PdfError('pdf_timeout', { detail: 'timeout', params: { max: 5 } }).toProblem().detail,
    ).toContain('5 ms')
    expect(pagesError(2).toProblem().detail).toContain('2 pages')
  })

  it('answers busy with Retry-After, everything with no-store problem+json', async () => {
    const busy = problemResponse(new PdfError('pdf_busy'))
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('5')
    expect(busy.headers.get('content-type')).toBe('application/problem+json')
    expect(busy.headers.get('cache-control')).toBe('no-store')
    expect(new PdfError('pdf_busy').headers).toEqual({ 'retry-after': '5' })
    const other = problemResponse(new PdfError('pdf_timeout'))
    expect(other.headers.get('retry-after')).toBeNull()
    expect(((await other.json()) as { code: string }).code).toBe('pdf_timeout')
  })

  it('builds the size errors from the catalog', () => {
    expect(pagesError(3).message).toBe('The document has more than 3 pages (limits.maxPages).')
    expect(bytesError(2048).message).toBe(
      'The document is larger than 2,048 bytes (limits.maxBytes).',
    )
  })
})

describe('issue', () => {
  it('renders messages from the catalog with parameters', () => {
    const one = issue(['Document', 'Page', 'Image'], 'image_too_large', { max: 10 })
    expect(one).toEqual({
      path: ['Document', 'Page', 'Image'],
      field: 'Document.Page.Image',
      code: 'image_too_large',
      params: { max: 10 },
      message: 'An image may have at most 10 bytes.',
    })
    expect(issue([], 'remote_image')).not.toHaveProperty('params')
    expect(issue([], 'something_else' as PdfIssueCode).message).toBe(
      PDF_MESSAGES['pdf.issue.invalid'],
    )
  })
})

describe('the catalog', () => {
  it('has a title and a hint for every code, and only sentences', () => {
    for (const code of CODES) {
      const short = code.slice('pdf_'.length)
      expect(PDF_MESSAGES).toHaveProperty(`pdf.${short}.title`)
      expect(PDF_MESSAGES).toHaveProperty(`pdf.${short}.hint`)
    }
    for (const [key, text] of Object.entries(PDF_MESSAGES)) {
      expect(key).toMatch(/^pdf\.[a-z_]+\.[a-z_]+$/)
      if (!key.endsWith('.title')) expect(text, key).toMatch(/[.)]$/)
      // ICU placeholders only: no Laravel-style :name left, no stray braces.
      expect(text, key).not.toMatch(/(^|\s):[a-z]/)
      expect(text.replace(/\{[a-z_]+\}/g, ''), key).not.toMatch(/[{}]/)
    }
  })

  it('renders an unknown key as the key itself', () => {
    expect(pdfText('pdf.detail.nope')).toBe('pdf.detail.nope')
  })
})

describe('registerPdfErrors', () => {
  it('registers every code once, with the English title', () => {
    const registry = createErrorRegistry()
    registerPdfErrors(registry)
    registerPdfErrors(registry)
    for (const code of CODES)
      expect(registry.get(code)).toMatchObject({
        code,
        owner: '@strutvane/pdf',
        status: PDF_ERROR_STATUS[code],
        title: pdfText(`pdf.${code.slice('pdf_'.length)}.title`),
      })
  })
})
