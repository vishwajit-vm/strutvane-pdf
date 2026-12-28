/**
 * A rendered PDF: its bytes, page count and size.
 *
 * The whole file is built in memory (bounded by `limits.maxBytes`) before anyone gets it, so the
 * page and size limits are checked on the finished file: a streaming API would start sending a
 * document that could still fail a limit, and a half-sent PDF can't be taken back.
 * {@link PdfDocument.stream} streams the finished bytes.
 *
 * @module
 */

/**
 * A rendered PDF.
 *
 * @example
 * const document = await pdf().render(InvoicePdf, props)
 * document.pages // 2
 */
export class PdfDocument {
  /** The file's bytes (starting with `%PDF-`). */
  readonly bytes: Uint8Array
  /** Pages in the file. */
  readonly pages: number

  constructor(bytes: Uint8Array, pages: number) {
    this.bytes = bytes
    this.pages = pages
  }

  /** The file's size in bytes. */
  get size(): number {
    return this.bytes.byteLength
  }

  /**
   * The bytes as a web stream (for `Response` bodies or `StorageDisk.put`).
   *
   * @example
   * new Response(document.stream())
   */
  stream(): ReadableStream<Uint8Array> {
    const bytes = this.bytes
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
  }
}
