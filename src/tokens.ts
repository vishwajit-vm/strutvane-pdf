/**
 * The container token for the PDF service (integration map: container tokens).
 *
 * @module
 */
import { type Token, token } from '@strutvane/framework/core'
import type { PdfService } from './service.ts'

/**
 * What `pdf()` resolves: the app's {@link PdfService}, bound by `PdfServiceProvider`.
 *
 * @example
 * app.make(PdfServiceToken).render(InvoicePdf, props)
 */
export const PdfServiceToken: Token<PdfService> = token<PdfService>('strutvane.pdf.service')
