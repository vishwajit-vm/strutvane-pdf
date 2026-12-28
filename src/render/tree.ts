/**
 * Render an expanded, checked {@link PdfNode} tree with react-pdf, in the current thread. The
 * default driver runs this inside a worker (`render/worker.ts`); tests run it directly.
 *
 * Before layout, every distinct PNG's data is inflated with a cap at the size its header
 * implies ({@link pngDataFits}): the decoder react-pdf uses has no output limit of its own.
 *
 * The page count comes from react-pdf's `onRender` callback, which receives the finished layout.
 * If a react-pdf update ever stops reporting it, the render fails closed (`pdf_render_failed`)
 * rather than skip the page limit. Output is collected only up to `limits.maxBytes`.
 *
 * @module
 */
import { pdf as reactPdf } from '@react-pdf/renderer'
import { createElement, type ReactElement } from 'react'
import { PdfError } from '../errors.ts'
import { assertNoFetchingFonts, loadFonts, type PdfFont } from '../fonts.ts'
import type { PdfLimits } from '../limits.ts'
import { formatPageNumber } from '../page-number.ts'
import type { PdfNode } from '../template/expand.ts'
import { pngDataFits } from '../template/images.ts'
import { assertRendererVersions, installedVersions } from './versions.ts'

/**
 * What one render needs besides the tree.
 *
 * @example
 * const options: RenderTreeOptions = { limits: DEFAULT_LIMITS, fonts: [], signal }
 */
export interface RenderTreeOptions {
  readonly limits: PdfLimits
  readonly fonts: readonly PdfFont[]
  readonly signal?: AbortSignal
}

/**
 * A finished render.
 *
 * @example
 * const { bytes, pages } = await renderTree(tree, options)
 */
export interface RenderTreeResult {
  readonly bytes: Uint8Array
  readonly pages: number
}

/** The layout react-pdf reports to `onRender`: a root whose children are the pages. */
interface LayoutReport {
  readonly _INTERNAL__LAYOUT__DATA_?: { readonly children?: readonly unknown[] }
}

let versionsChecked = false

/**
 * Render a tree (see the module docs).
 *
 * @throws PdfError `pdf_too_large` (pages, bytes), `pdf_render_failed` (layout or writing
 * failed, no page count, an unexpected renderer version, a font that would fetch)
 * @example
 * const { bytes, pages } = await renderTree(expanded.tree, { limits, fonts })
 */
export async function renderTree(
  tree: PdfNode,
  { limits, fonts, signal }: RenderTreeOptions,
): Promise<RenderTreeResult> {
  signal?.throwIfAborted()
  if (!versionsChecked) {
    let installed: Record<string, string>
    try {
      installed = installedVersions()
    } catch (error) {
      throw new PdfError('pdf_render_failed', {
        message: 'The renderer packages could not be found.',
        hint: 'Reinstall the app (npm ci): @strutvane/pdf depends on exact @react-pdf/* versions.',
        cause: error,
      })
    }
    assertRendererVersions(installed)
    versionsChecked = true
  }
  assertImagesFit(tree)
  loadFonts(fonts)
  assertNoFetchingFonts()
  let pages: number | undefined
  const onRender = (report: LayoutReport): void => {
    const children = report._INTERNAL__LAYOUT__DATA_?.children
    pages = Array.isArray(children) ? children.length : undefined
  }
  const document = toElement(tree, onRender)
  let stream: NodeJS.ReadableStream
  try {
    stream = await reactPdf(document as Parameters<typeof reactPdf>[0]).toBuffer()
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
      signal?.throwIfAborted()
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Uint8Array)
      size += bytes.byteLength
      if (size > limits.maxBytes) throw bytesError(limits.maxBytes)
      chunks.push(bytes)
    }
  } catch (error) {
    destroy()
    if (error instanceof PdfError || signal?.aborted === true) throw error
    throw new PdfError('pdf_render_failed', {
      message: 'The renderer failed while writing the document.',
      cause: error,
    })
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks, size)), pages }
}

/** Refuse the render when a PNG's data would inflate past its header's size (each image once). */
function assertImagesFit(tree: PdfNode): void {
  const seen = new Set<Uint8Array>()
  const visit = (node: PdfNode): void => {
    const src = node.props['src']
    if (
      (node.type === 'IMAGE' || node.type === 'IMAGE_BACKGROUND') &&
      src instanceof Uint8Array &&
      !seen.has(src)
    ) {
      seen.add(src)
      if (!pngDataFits(src))
        throw new PdfError('pdf_content_refused', {
          message: 'An image’s data is larger than its header says, or corrupt.',
          hint: 'Re-save the image with an ordinary editor, or pass a JPEG.',
        })
    }
    for (const child of node.children) if (typeof child !== 'string') visit(child)
  }
  visit(tree)
}

/**
 * Turn a checked node back into a react-pdf element: image bytes become `Buffer`s (what
 * react-pdf embeds without caching or fetching), a `pageNumberFormat` becomes a `render`
 * callback, and the `Document` reports its layout.
 */
function toElement(node: PdfNode, onRender: (report: LayoutReport) => void): ReactElement {
  const props: Record<string, unknown> = { ...node.props }
  const src = props['src']
  if ((node.type === 'IMAGE' || node.type === 'IMAGE_BACKGROUND') && src instanceof Uint8Array)
    props['src'] = Buffer.from(src.buffer, src.byteOffset, src.byteLength)
  const format = props['pageNumberFormat']
  if (typeof format === 'string') {
    delete props['pageNumberFormat']
    props['render'] = (page: Parameters<typeof formatPageNumber>[1]) =>
      formatPageNumber(format, page)
  }
  if (node.type === 'DOCUMENT') props['onRender'] = onRender
  const children = node.children.map((child) =>
    typeof child === 'string' ? child : toElement(child, onRender),
  )
  return createElement(node.type, props, ...children)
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
