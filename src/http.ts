/**
 * The HTTP download helper (RFC-0032 §5.5): a `Response` with the right headers for a PDF.
 *
 * The file name is the risky part: it usually comes from data (`Invoice ${customer}.pdf`), and a
 * header value is a place where a CR/LF splits the response, a `"` ends the parameter, and a
 * bidi override makes `fdp.exe` look like `exe.pdf`. So every name goes through one path:
 *
 * 1. the framework's `sanitizeFileName` (NFC, path parts, control and bidi characters removed,
 *    at most 200 characters, never empty);
 * 2. `.pdf` is added unless the name already ends with it (a download named `report.html` would
 *    be saved, and opened, as HTML);
 * 3. it is written twice: an ASCII fallback in `filename` (everything outside printable ASCII,
 *    and `"`, `\`, `%`, `;`, replaced by `_`) and the RFC 8187 UTF-8 encoding in `filename*`
 *    (RFC 6266 §4.3: readers that understand `filename*` prefer it);
 * 4. the finished header is checked to hold printable ASCII only, or the helper throws.
 *
 * These helpers add no route: the app's own route decides who may download what.
 *
 * @module
 */
import { sanitizeFileName } from '@strutvane/framework'
import type { PdfDocument } from './document.ts'

/**
 * Options for {@link pdfResponse}.
 *
 * @example
 * const options: PdfResponseOptions = { filename: 'Invoice 42.pdf', inline: false }
 */
export interface PdfResponseOptions {
  /** The download name (sanitised; `.pdf` added unless it ends with it). */
  readonly filename: string
  /** Ask the browser to show the file instead of saving it. Default `false` (attachment). */
  readonly inline?: boolean
  /**
   * `no-store` (default: invoices and reports are personal, so no copy is kept anywhere), or
   * `private` (the browser may keep a copy; shared caches never do).
   */
  readonly cache?: 'no-store' | 'private'
}

/**
 * The `Content-Disposition` header value for a download name.
 *
 * @example
 * contentDisposition('Invoice — March.pdf')
 * // attachment; filename="Invoice _ March.pdf"; filename*=UTF-8''Invoice%20%E2%80%94%20March.pdf
 */
export function contentDisposition(filename: string, inline = false): string {
  // toWellFormed: a lone surrogate (possible in JSON data) would make encodeURIComponent throw.
  let name = sanitizeFileName(filename).toWellFormed()
  if (!/\.pdf$/i.test(name)) name = `${name}.pdf`
  const ascii = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  const value = `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encoded}`
  // Belt and braces: nothing above can produce a control or non-ASCII character, and a header
  // must never carry one.
  if (!/^[\x20-\x7e]+$/.test(value))
    throw new TypeError('The download name could not be made safe for a header.')
  return value
}

/**
 * A `Response` for a PDF: `Content-Type: application/pdf`, `Content-Length`, a safe
 * `Content-Disposition`, `X-Content-Type-Options: nosniff` and `Cache-Control` (`no-store` by
 * default).
 *
 * @example
 * router.get('/invoices/{id}/pdf', async (ctx) => {
 *   const invoice = await Invoice.findOrFail(ctx.params.id)   // the app's own authorization
 *   return pdfResponse(await pdf().render(InvoicePdf, { invoice }), { filename: `Invoice ${invoice.number}.pdf` })
 * })
 */
export function pdfResponse(
  document: PdfDocument | Uint8Array,
  options: PdfResponseOptions,
): Response {
  const bytes = document instanceof Uint8Array ? document : document.bytes
  const headers = new Headers({
    'content-type': 'application/pdf',
    'content-length': String(bytes.byteLength),
    'content-disposition': contentDisposition(options.filename, options.inline === true),
    'x-content-type-options': 'nosniff',
    'cache-control':
      options.cache === 'private' ? 'private, max-age=0, must-revalidate' : 'no-store',
  })
  // A copy into a fresh ArrayBuffer: the Response must not share memory the caller may reuse.
  return new Response(new Uint8Array(bytes), { status: 200, headers })
}
