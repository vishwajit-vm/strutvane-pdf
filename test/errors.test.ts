/**
 * The error model: codes with statuses from the catalog, RFC 9457 bodies, issue messages from the
 * catalog, the framework registry.
 */
import { createErrorRegistry, StrutvaneError } from '@strutvane/framework/core'
import { describe, expect, it } from 'vitest'
import {
  ISSUE_MESSAGES,
  isPdfError,
  issue,
  MAX_ISSUES,
  PdfError,
  type PdfErrorCode,
  PROBLEMS,
  problemResponse,
  refused,
  registerPdfErrors,
} from '../src/errors.ts'

describe('PdfError', () => {
  it('carries the catalog status, title and hint, and is a StrutvaneError', () => {
    for (const code of Object.keys(PROBLEMS) as PdfErrorCode[]) {
      const error = new PdfError(code)
      expect(error).toBeInstanceOf(StrutvaneError)
      expect(isPdfError(error)).toBe(true)
      expect(error.code).toBe(code)
      expect(error.status).toBe(PROBLEMS[code].status)
      expect(error.message).toBe(PROBLEMS[code].title)
      expect(error.hint).toBe(PROBLEMS[code].hint)
      expect(code).toMatch(/^pdf_[a-z_]+$/)
    }
    expect(isPdfError(new Error('x'))).toBe(false)
  })

  it('keeps a cause, a message and a hint of its own', () => {
    const cause = new Error('inner')
    const error = new PdfError('pdf_render_failed', { message: 'm', hint: 'h', cause })
    expect(error.cause).toBe(cause)
    expect(error.message).toBe('m')
    expect(error.hint).toBe('h')
    expect(new PdfError('pdf_timeout').cause).toBeUndefined()
  })

  it('renders an RFC 9457 body, issues only when there are some', () => {
    expect(new PdfError('pdf_too_large').toProblem()).toEqual({
      type: 'about:blank',
      title: PROBLEMS.pdf_too_large.title,
      status: 413,
      code: 'pdf_too_large',
      detail: PROBLEMS.pdf_too_large.title,
      hint: PROBLEMS.pdf_too_large.hint,
    })
    const many = Array.from({ length: MAX_ISSUES + 5 }, () => issue(['Image'], 'remote_image'))
    const error = refused(many)
    expect(error.code).toBe('pdf_content_refused')
    expect(error.status).toBe(422)
    expect(error.issues).toHaveLength(MAX_ISSUES)
    expect(error.toProblem().issues).toHaveLength(MAX_ISSUES)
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
    expect(issue([], 'something_else').message).toBe('This part of the document is not allowed.')
    for (const message of Object.values(ISSUE_MESSAGES)) expect(message).toMatch(/\.$/)
  })
})

describe('registerPdfErrors', () => {
  it('registers every code once', () => {
    const registry = createErrorRegistry()
    registerPdfErrors(registry)
    registerPdfErrors(registry)
    for (const code of Object.keys(PROBLEMS))
      expect(registry.get(code)).toMatchObject({ code, owner: '@strutvane/pdf' })
  })
})
