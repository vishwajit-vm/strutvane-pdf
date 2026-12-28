/**
 * `pdf()`: the PDF service of the current app, like `Pdf::` in laravel-dompdf.
 *
 * @module
 */
import { app } from '@strutvane/framework'
import { PdfError } from './errors.ts'
import type { PdfService } from './service.ts'
import { PdfServiceToken } from './tokens.ts'

/**
 * The current app's PDF service.
 *
 * @throws PdfError `pdf_not_installed` when `PdfServiceProvider` isn't listed
 * @example
 * const document = await pdf().render(InvoicePdf, { number: 'INV-0042' })
 */
export function pdf(): PdfService {
  const container = app().container
  if (!container.has(PdfServiceToken)) throw new PdfError('pdf_not_installed')
  return container.make(PdfServiceToken)
}
