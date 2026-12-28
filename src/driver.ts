/**
 * The renderer driver interface and the default driver (RFC-0032 §6).
 *
 * A driver receives the **expanded and checked** document (a {@link PdfNode} tree of react-pdf
 * primitives with plain-data props, images as checked bytes, links from the allow-list; see
 * `template/expand.ts`), so every driver gets the same guarantees. It must count pages and stop
 * collecting output past `limits.maxBytes`; the service re-checks both anyway, so a driver can
 * never widen a limit.
 *
 * @module
 */
import type { PdfFont } from './fonts.ts'
import type { PdfLimits } from './limits.ts'
import { type RenderPool, sharedPool } from './render/pool.ts'
import type { PdfNode } from './template/expand.ts'

/**
 * What a driver gets with the document.
 *
 * @example
 * const context: PdfDriverContext = { limits: DEFAULT_LIMITS, fonts: [], signal: AbortSignal.timeout(30_000) }
 */
export interface PdfDriverContext {
  readonly limits: PdfLimits
  /** The app's fonts (`config/pdf.ts`), as `data:` sources. */
  readonly fonts: readonly PdfFont[]
  /** Aborted on timeout or by the caller: stop work and reject with its reason. */
  readonly signal: AbortSignal
}

/**
 * What a driver returns.
 *
 * @example
 * const result: PdfDriverResult = { bytes, pages: 3 }
 */
export interface PdfDriverResult {
  readonly bytes: Uint8Array
  readonly pages: number
}

/**
 * A renderer. Register more with `pdf().extend(driver)` in a provider's `register()`, and pick
 * one with `config/pdf.ts` `driver`.
 *
 * @example
 * const driver: PdfDriver = { name: 'my-driver', async render(tree, { limits, signal }) { … } }
 */
export interface PdfDriver {
  /** A lowercase name, unique in the app. */
  readonly name: string
  render(document: PdfNode, context: PdfDriverContext): Promise<PdfDriverResult>
}

/**
 * The default driver: @react-pdf/renderer, pure JavaScript (pdfkit, fontkit and yoga-layout as
 * embedded WebAssembly), no browser, no native binary, no install script, run in a worker
 * thread that is terminated at the deadline (`render/pool.ts`).
 *
 * @example
 * const { bytes, pages } = await reactPdfDriver().render(tree, { limits, fonts: [], signal })
 */
export function reactPdfDriver(options: { readonly pool?: RenderPool } = {}): PdfDriver {
  return {
    name: 'react-pdf',
    render(document, { limits, fonts, signal }) {
      return (options.pool ?? sharedPool()).run({ tree: document, limits, fonts, signal })
    },
  }
}
