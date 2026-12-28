/**
 * The PDF package's error codes, issue messages and its error class.
 *
 * Every problem the package raises (RFC 9457, RFC-0003) carries a stable, lowercase `snake_case`
 * `code`, an HTTP status and a hint that says how to fix it; a refused document carries every
 * issue at once. Titles, hints and issue messages come from the fixed catalogs below: they never
 * echo the template's props, image bytes, URLs or file names (an issue's `params` hold limits and
 * names of ours only), because props are usually personal data (an invoice's customer).
 *
 * @module
 */
import type { ValidationIssue } from '@strutvane/framework/contracts'
import { type ErrorRegistry, StrutvaneError } from '@strutvane/framework/core'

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

/** One catalog entry: the HTTP status, the title and how to fix it. */
export interface PdfProblem {
  readonly status: number
  readonly title: string
  readonly hint: string
}

/**
 * The problem catalog.
 *
 * @example
 * PROBLEMS.pdf_too_large.status // 413
 */
export const PROBLEMS: Readonly<Record<PdfErrorCode, PdfProblem>> = Object.freeze({
  pdf_invalid_config: {
    status: 500,
    title: 'PDF rendering is misconfigured',
    hint: 'Fix the setting named in the message in config/pdf.ts.',
  },
  pdf_not_installed: {
    status: 500,
    title: 'PDF rendering is not installed',
    hint: 'List PdfServiceProvider in bootstrap/providers.ts (node strut install:pdf does it).',
  },
  pdf_template_invalid: {
    status: 500,
    title: 'The PDF template can not be rendered',
    hint: 'Templates are plain functions of their props that return a <Document> of <Page>s built from the @strutvane/pdf primitives; load data before rendering (no hooks, no async components).',
  },
  pdf_template_failed: {
    status: 500,
    title: 'The PDF template failed',
    hint: 'A component of the template threw; the error is attached as the cause.',
  },
  pdf_content_refused: {
    status: 422,
    title: 'The document contains content that is not allowed',
    hint: 'Fix every issue listed in issues: images must be PNG or JPEG bytes (or data: URLs), and links must use an allowed scheme.',
  },
  pdf_too_large: {
    status: 413,
    title: 'The document is too large',
    hint: 'Split the document, or raise the limit named in the message in config/pdf.ts limits.',
  },
  pdf_timeout: {
    status: 503,
    title: 'The document took too long to render',
    hint: 'Render large documents on the queue (pdf().queue()), or raise limits.timeoutMs in config/pdf.ts.',
  },
  pdf_busy: {
    status: 503,
    title: 'Too many documents are being rendered',
    hint: 'Try again in a few seconds; heavy documents belong on the queue (pdf().queue()).',
  },
  pdf_render_failed: {
    status: 500,
    title: 'The document could not be rendered',
    hint: 'Check the fonts the template names (config/pdf.ts fonts) and its images; the app log (module pdf) has the details.',
  },
  pdf_unknown_template: {
    status: 500,
    title: 'Unknown PDF template',
    hint: "Register the template by name in a provider's boot(): pdf().template('invoice', InvoicePdf).",
  },
  pdf_invalid_target: {
    status: 500,
    title: 'The document can not be stored there',
    hint: 'Use a lowercase storage key such as invoices/inv-0042.pdf (segments of a-z, 0-9, ., _, = and -) on a disk listed in config/filesystems.ts.',
  },
  pdf_queue_unavailable: {
    status: 500,
    title: 'Queued rendering is not available',
    hint: 'Configure a queue (config/queue.ts) so the app binds the queue manager, or render with pdf().store() in the request.',
  },
})

/**
 * Issue codes and their messages (`:max` and `:min` are limits of ours, `:name` an element or
 * prop name, cleaned to letters, digits and `_`).
 *
 * @example
 * ISSUE_MESSAGES.remote_image // 'Images must be PNG or JPEG bytes or data: URLs; nothing is fetched.'
 */
export const ISSUE_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  remote_image: 'Images must be PNG or JPEG bytes or data: URLs; nothing is fetched.',
  image_missing: 'This image has no source.',
  image_format: 'This image is not a valid PNG or JPEG.',
  image_too_large: 'An image may have at most :max bytes.',
  image_too_many_pixels: 'An image may have at most :max pixels.',
  images_too_many_pixels: 'All image uses together may have at most :max pixels.',
  images_too_much_decoded:
    'All image uses together may decode to at most :max bytes (a PNG decodes to its full pixel size, whatever its file size).',
  images_too_large: 'All images together may have at most :max bytes.',
  image_not_found: 'This image does not exist.',
  unsafe_link: 'Links must use one of the schemes :schemes, or point to an #anchor.',
  unsupported_element: 'The element :name is not supported.',
  unsupported_prop: 'The prop :name is not supported on this element.',
  invalid_prop: 'The value of :name is not allowed.',
  page_size: 'A page size is a name such as A4, or sides from :min to :max points.',
})

/** The most issues one problem carries. */
export const MAX_ISSUES = 20

/**
 * One issue with its message from the catalog.
 *
 * @example
 * issue(['Document', 'Page', 'Image'], 'image_too_large', { max: 5242880 })
 */
export function issue(
  path: readonly (string | number)[],
  code: string,
  params: Readonly<Record<string, string | number>> = {},
): ValidationIssue {
  let message = ISSUE_MESSAGES[code] ?? 'This part of the document is not allowed.'
  for (const [name, value] of Object.entries(params))
    message = message.replaceAll(`:${name}`, String(value))
  return {
    path: [...path],
    field: path.join('.'),
    code,
    ...(Object.keys(params).length === 0 ? {} : { params: { ...params } }),
    message,
  }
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
 * An error the PDF package raises on purpose: a code, a fixed message, a hint and, for refused
 * content, the issues. It is a framework `StrutvaneError` with its codes registered by the
 * provider (`registerPdfErrors`), so an error a route doesn't catch still answers with its own
 * status and code through the framework's exception handler.
 *
 * @example
 * throw new PdfError('pdf_too_large', { message: 'The document has more than 500 pages (limits.maxPages).' })
 */
export class PdfError extends StrutvaneError {
  /** The stable, lowercase code. */
  declare readonly code: PdfErrorCode
  /** How to fix it. */
  readonly hint: string
  /** The HTTP status this error answers with. */
  declare readonly status: number
  /** For `pdf_content_refused`: every issue (at most {@link MAX_ISSUES}). */
  readonly issues: readonly ValidationIssue[]

  constructor(
    code: PdfErrorCode,
    options: {
      readonly message?: string
      readonly hint?: string
      readonly issues?: readonly ValidationIssue[]
      readonly cause?: unknown
    } = {},
  ) {
    const known = PROBLEMS[code]
    super(code, {
      status: known.status,
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      ...(code === 'pdf_busy' ? { headers: { 'retry-after': '5' } } : {}),
    })
    this.name = 'PdfError'
    this.message = options.message ?? known.title
    this.hint = options.hint ?? known.hint
    this.issues = (options.issues ?? []).slice(0, MAX_ISSUES)
  }

  /**
   * The RFC 9457 body. `detail` is the error's message, which the package always writes itself
   * (never from props).
   *
   * @example
   * Response.json(error.toProblem(), { status: error.status })
   */
  toProblem(): PdfProblemBody {
    return {
      type: 'about:blank',
      title: PROBLEMS[this.code].title,
      status: this.status,
      code: this.code,
      detail: this.message,
      hint: this.hint,
      ...(this.issues.length === 0 ? {} : { issues: this.issues }),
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
 * `Retry-After: 5`. Use it in a route, or for every PDF error at once in `bootstrap/app.ts`:
 * `exceptions.render(PdfError, (error) => problemResponse(error))`.
 *
 * @example
 * try { return await pdf().download(InvoicePdf, props, { filename }) }
 * catch (error) { if (isPdfError(error)) return problemResponse(error); throw error }
 */
export function problemResponse(error: PdfError): Response {
  const headers = new Headers({
    'content-type': 'application/problem+json',
    'cache-control': 'no-store',
  })
  if (error.code === 'pdf_busy') headers.set('retry-after', '5')
  return new Response(JSON.stringify(error.toProblem()), { status: error.status, headers })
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
 * Register the package's codes (status and title) with the app's error registry, so the
 * framework's exception handler renders an uncaught {@link PdfError} as its own problem. Codes
 * already registered are left alone (a second boot in one process).
 *
 * @example
 * registerPdfErrors(app.make(ErrorRegistryToken))
 */
export function registerPdfErrors(registry: ErrorRegistry): void {
  for (const [code, problem] of Object.entries(PROBLEMS))
    if (registry.get(code) === undefined)
      registry.register({
        code,
        status: problem.status,
        title: problem.title,
        owner: '@strutvane/pdf',
      })
}
