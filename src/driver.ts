/**
 * The renderer driver interface and the default driver (RFC-0032 §6).
 *
 * A driver receives the **expanded and checked** document (only react-pdf primitives, images as
 * checked bytes, links from the allow-list; see `template/expand.ts`), so every driver gets the
 * same guarantees. It must count pages and stop collecting output past `limits.maxBytes`; the
 * service re-checks both anyway, so a driver can never widen a limit.
 *
 * @module
 */
import { pdf as reactPdf } from '@react-pdf/renderer'
import { cloneElement, type ReactElement } from 'react'
import { PdfError } from './errors.ts'
import { assertNoFetchingFonts } from './fonts.ts'
import type { PdfLimits } from './limits.ts'

/**
 * What a driver gets with the document.
 *
 * @example
 * const context: PdfDriverContext = { limits: DEFAULT_LIMITS, signal: AbortSignal.timeout(30_000) }
 */
export interface PdfDriverContext {
  readonly limits: PdfLimits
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
 * const driver: PdfDriver = { name: 'my-driver', async render(document, { limits, signal }) { … } }
 */
export interface PdfDriver {
  /** A lowercase name, unique in the app. */
  readonly name: string
  render(document: ReactElement, context: PdfDriverContext): Promise<PdfDriverResult>
}

/** The layout react-pdf reports to `onRender`: a root whose children are the pages. */
interface LayoutReport {
  readonly _INTERNAL__LAYOUT__DATA_?: { readonly children?: readonly unknown[] }
}

/**
 * The default driver: @react-pdf/renderer, pure JavaScript (pdfkit, fontkit and yoga-layout as
 * embedded WebAssembly), no browser, no native binary, no install script.
 *
 * The page count comes from react-pdf's `onRender` callback, which receives the finished layout.
 * If a react-pdf update ever stops reporting it, the driver fails closed (`pdf_render_failed`)
 * rather than skip the page limit.
 *
 * @example
 * const { bytes, pages } = await reactPdfDriver().render(element, { limits, signal })
 */
export function reactPdfDriver(): PdfDriver {
  return {
    name: 'react-pdf',
    async render(document, { limits, signal }) {
      signal.throwIfAborted()
      // react-pdf's font store is global: fail closed if anything in it would fetch or read.
      assertNoFetchingFonts()
      let pages: number | undefined
      const reported = cloneElement(document as ReactElement<Record<string, unknown>>, {
        onRender: (report: LayoutReport) => {
          const children = report._INTERNAL__LAYOUT__DATA_?.children
          pages = Array.isArray(children) ? children.length : undefined
        },
      })
      let stream: NodeJS.ReadableStream
      try {
        stream = await reactPdf(reported as Parameters<typeof reactPdf>[0]).toBuffer()
      } catch (error) {
        if (error instanceof PdfError) throw error
        throw new PdfError('pdf_render_failed', {
          message: 'The renderer failed to lay out the document.',
          cause: error,
        })
      }
      const destroy = (): void => {
        ;(stream as { destroy?: () => void }).destroy?.()
      }
      if (pages === undefined) {
        destroy()
        throw new PdfError('pdf_render_failed', {
          message: 'The renderer did not report a page count, so the page limit cannot be checked.',
        })
      }
      if (pages > limits.maxPages) {
        destroy()
        throw pagesError(limits.maxPages)
      }
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        for await (const chunk of stream) {
          signal.throwIfAborted()
          const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Uint8Array)
          size += bytes.byteLength
          if (size > limits.maxBytes) throw bytesError(limits.maxBytes)
          chunks.push(bytes)
        }
      } catch (error) {
        destroy()
        if (error instanceof PdfError || signal.aborted) throw error
        throw new PdfError('pdf_render_failed', {
          message: 'The renderer failed while writing the document.',
          cause: error,
        })
      }
      return { bytes: new Uint8Array(Buffer.concat(chunks, size)), pages }
    },
  }
}

/**
 * The `pdf_too_large` error for the page limit.
 *
 * @example
 * throw pagesError(500)
 */
export function pagesError(max: number): PdfError {
  return new PdfError('pdf_too_large', {
    message: `The document has more than ${max} pages (limits.maxPages).`,
  })
}

/**
 * The `pdf_too_large` error for the size limit.
 *
 * @example
 * throw bytesError(20 * 1024 * 1024)
 */
export function bytesError(max: number): PdfError {
  return new PdfError('pdf_too_large', {
    message: `The document is larger than ${max} bytes (limits.maxBytes).`,
  })
}
