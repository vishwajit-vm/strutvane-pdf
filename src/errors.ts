/**
 * The PDF package's error codes and its error class.
 *
 * Every problem the package raises (RFC 9457, RFC-0003) carries a stable, lowercase `snake_case`
 * `code`, an HTTP status and a hint that says how to fix it; a refused document carries every
 * issue at once. Titles, hints, details and issue messages are `pdf.*` catalog keys
 * (`messages.ts`): code names a key and passes params, never a sentence, so an app can reword
 * every text per locale. They never echo the template's props, image bytes, URLs or file names
 * (params hold limits and names of ours only), because props are usually personal data (an
 * invoice's customer).
 *
 * @module
 */
import type { ValidationIssue } from '@strutvane/framework/contracts'
import { type ErrorRegistry, StrutvaneError } from '@strutvane/framework/core'
import {
  isPdfMessageKey,
  type PdfDetail,
  type PdfHint,
  type PdfIssueCode,
  type PdfParams,
  type PdfTextSource,
  pdfText,
} from './messages.ts'

/**
 * The stable problem codes.
 *
 * @example
 * const code: PdfErrorCode = 'pdf_too_large'
 */
export type PdfErrorCode =
  | 'pdf_invalid_config'
  | 'pdf_not_installed'
  | 'pdf_template_invalid'
  | 'pdf_template_failed'
  | 'pdf_content_refused'
  | 'pdf_too_large'
  | 'pdf_timeout'
  | 'pdf_busy'
  | 'pdf_render_failed'
  | 'pdf_unknown_template'
  | 'pdf_invalid_target'
  | 'pdf_queue_unavailable'

/**
 * Each code's HTTP status (its title and hint are the catalog keys `pdf.<code>.title` and
 * `pdf.<code>.hint`, the code without its `pdf_` prefix).
 *
 * @example
 * PDF_ERROR_STATUS.pdf_too_large // 413
 */
export const PDF_ERROR_STATUS: Readonly<Record<PdfErrorCode, number>> = Object.freeze({
  pdf_invalid_config: 500,
  pdf_not_installed: 500,
  pdf_template_invalid: 500,
  pdf_template_failed: 500,
  pdf_content_refused: 422,
  pdf_too_large: 413,
  pdf_timeout: 503,
  pdf_busy: 503,
  pdf_render_failed: 500,
  pdf_unknown_template: 500,
  pdf_invalid_target: 500,
  pdf_queue_unavailable: 500,
})

/**
 * Is `value` one of the package's codes?
 *
 * @example
 * isPdfErrorCode('pdf_busy') // true
 */
export function isPdfErrorCode(value: unknown): value is PdfErrorCode {
  return typeof value === 'string' && Object.hasOwn(PDF_ERROR_STATUS, value)
}

/** The catalog key of a code's title or hint. */
function codeKey(code: PdfErrorCode, part: 'title' | 'hint'): string {
  return `pdf.${code.slice('pdf_'.length)}.${part}`
}

/** The most issues one problem carries. */
export const MAX_ISSUES = 20

/**
 * One issue, its message rendered from the English catalog (`pdf.issue.<code>`); a problem
 * renders it again in the app's locale (`toProblem({ messages, locale })`).
 *
 * @example
 * issue(['Document', 'Page', 'Image'], 'image_too_large', { max: 5242880 })
 */
export function issue(
  path: readonly (string | number)[],
  code: PdfIssueCode,
  params: PdfParams = {},
): ValidationIssue {
  return {
    path: [...path],
    field: path.join('.'),
    code,
    ...(Object.keys(params).length === 0 ? {} : { params: { ...params } }),
    message: issueText(code, params),
  }
}

function issueText(code: string, params: PdfParams, source: PdfTextSource = {}): string {
  const key = `pdf.issue.${code}`
  return pdfText(isPdfMessageKey(key) ? key : 'pdf.issue.invalid', params, source)
}

/**
 * The RFC 9457 body of a PDF problem.
 *
 * @example
 * const body: PdfProblemBody = error.toProblem()
 */
export interface PdfProblemBody {
  readonly type: string
  readonly title: string
  readonly status: number
  readonly code: PdfErrorCode
  readonly detail: string
  readonly hint: string
  readonly issues?: readonly ValidationIssue[]
}

/**
 * What a {@link PdfError} is built from: catalog names and params, never text.
 *
 * @example
 * const options: PdfErrorOptions = { detail: 'pages', params: { max: 500 } }
 */
export interface PdfErrorOptions {
  /** `pdf.detail.<detail>`; default: the code's title. */
  readonly detail?: PdfDetail
  /** `pdf.hint.<hint>`; default: the code's own hint. */
  readonly hint?: PdfHint
  /** Rendered into the detail and the hint. */
  readonly params?: PdfParams
  /** For `pdf_content_refused`: every issue (at most {@link MAX_ISSUES} are kept). */
  readonly issues?: readonly ValidationIssue[]
  readonly cause?: unknown
}

/**
 * An error the PDF package raises on purpose: a code, a detail and a hint from the catalog and,
 * for refused content, the issues. It is a framework `StrutvaneError` with its codes registered
 * by the provider (`registerPdfErrors`), so an error a route doesn't catch still answers with
 * its own status and code through the framework's exception handler. `message` and `hint` are
 * the English texts (for logs); `toProblem()` renders them in the app's locale.
 *
 * @example
 * throw new PdfError('pdf_too_large', { detail: 'pages', params: { max: 500 } })
 */
export class PdfError extends StrutvaneError {
  /** The stable, lowercase code. */
  declare readonly code: PdfErrorCode
  /** The HTTP status this error answers with. */
  declare readonly status: number
  /** The catalog key of the detail. */
  readonly detailKey: string
  /** The catalog key of the hint. */
  readonly hintKey: string
  /** How to fix it (English; see {@link toProblem} for the app's locale). */
  readonly hint: string
  /** For `pdf_content_refused`: every issue (at most {@link MAX_ISSUES}). */
  readonly issues: readonly ValidationIssue[]

  constructor(code: PdfErrorCode, options: PdfErrorOptions = {}) {
    const params = options.params ?? {}
    super(code, {
      status: PDF_ERROR_STATUS[code],
      params,
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      ...(code === 'pdf_busy' ? { headers: { 'retry-after': '5' } } : {}),
    })
    this.name = 'PdfError'
    this.detailKey =
      options.detail === undefined ? codeKey(code, 'title') : `pdf.detail.${options.detail}`
    this.hintKey = options.hint === undefined ? codeKey(code, 'hint') : `pdf.hint.${options.hint}`
    this.message = pdfText(this.detailKey, params)
    this.hint = pdfText(this.hintKey, params)
    this.issues = (options.issues ?? []).slice(0, MAX_ISSUES)
  }

  /**
   * The RFC 9457 body, its texts from `source.messages` in `source.locale` when given (the
   * app's catalog, `pdf().problem(error)` passes it), else in English.
   *
   * A server error (status 500 and up) answers with the code's own title and hint only, unless
   * `source.verbose` is set: its specific detail names config paths, disks or renderer versions,
   * which are for the operator (the log has them in `error.message`). Client errors (413, 422)
   * and 503s keep their detail: it says what to change.
   *
   * @example
   * Response.json(error.toProblem({ messages, locale: 'pt-BR' }), { status: error.status })
   */
  toProblem(source: PdfTextSource = {}): PdfProblemBody {
    const params = this.params as PdfParams
    const specific = this.status < 500 || this.status === 503 || source.verbose === true
    const title = pdfText(codeKey(this.code, 'title'), params, source)
    return {
      type: 'about:blank',
      title,
      status: this.status,
      code: this.code,
      detail: specific ? pdfText(this.detailKey, params, source) : title,
      hint: pdfText(specific ? this.hintKey : codeKey(this.code, 'hint'), params, source),
      ...(this.issues.length === 0
        ? {}
        : {
            issues: this.issues.map((one) => ({
              ...one,
              message: issueText(one.code, (one.params ?? {}) as PdfParams, source),
            })),
          }),
    }
  }
}

/**
 * Is `value` a {@link PdfError}?
 *
 * @example
 * if (isPdfError(error)) return problemResponse(error)
 */
export function isPdfError(value: unknown): value is PdfError {
  return value instanceof PdfError
}

/**
 * The `application/problem+json` response for a {@link PdfError}; `pdf_busy` adds
 * `Retry-After: 5`. Texts are English unless `source` names the app's catalog and locale;
 * `pdf().problem(error)` does that for you. For every PDF error at once, in `bootstrap/app.ts`:
 * `exceptions.render(PdfError, (error) => pdf().problem(error))`.
 *
 * @example
 * try { return await pdf().download(InvoicePdf, props, { filename }) }
 * catch (error) { if (isPdfError(error)) return problemResponse(error); throw error }
 */
export function problemResponse(error: PdfError, source: PdfTextSource = {}): Response {
  const headers = new Headers({
    'content-type': 'application/problem+json',
    'cache-control': 'no-store',
  })
  if (error.code === 'pdf_busy') headers.set('retry-after', '5')
  return new Response(JSON.stringify(error.toProblem(source)), { status: error.status, headers })
}

/**
 * A `pdf_content_refused` error for a list of issues.
 *
 * @example
 * throw refused([issue(['Image'], 'remote_image')])
 */
export function refused(issues: readonly ValidationIssue[]): PdfError {
  return new PdfError('pdf_content_refused', { issues })
}

/**
 * The `pdf_too_large` error for the page limit.
 *
 * @example
 * throw pagesError(500)
 */
export function pagesError(max: number): PdfError {
  return new PdfError('pdf_too_large', { detail: 'pages', params: { max } })
}

/**
 * The `pdf_too_large` error for the size limit.
 *
 * @example
 * throw bytesError(20 * 1024 * 1024)
 */
export function bytesError(max: number): PdfError {
  return new PdfError('pdf_too_large', { detail: 'bytes', params: { max } })
}

/**
 * Register the package's codes (status and English title, the fallback when no catalog defines
 * `errors.<code>.title`) with the app's error registry, so the framework's exception handler
 * renders an uncaught {@link PdfError} as its own problem. Codes already registered are left
 * alone (a second boot in one process).
 *
 * @example
 * registerPdfErrors(app.make(ErrorRegistryToken))
 */
export function registerPdfErrors(registry: ErrorRegistry): void {
  for (const [code, status] of Object.entries(PDF_ERROR_STATUS) as [PdfErrorCode, number][])
    if (registry.get(code) === undefined)
      registry.register({
        code,
        status,
        title: pdfText(codeKey(code, 'title')),
        owner: '@strutvane/pdf',
      })
}
