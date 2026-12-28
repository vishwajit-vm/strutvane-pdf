/**
 * `@strutvane/pdf`: PDFs (invoices, reports) from React templates for Strutvane apps, in the
 * spirit of barryvdh/laravel-dompdf, without a headless browser. Most apps only need the
 * provider (`@strutvane/pdf/provider`, listed by the installer) and, in app code:
 *
 * ```ts
 * import { createElement as h } from 'react'
 * import { Document, Page, Text, pdf } from '@strutvane/pdf'
 *
 * const InvoicePdf = ({ number }: { number: string }) =>
 *   h(Document, null, h(Page, { size: 'A4' }, h(Text, null, `Invoice ${number}`)))
 *
 * return pdf().download(InvoicePdf, { number: 'INV-0042' }, { filename: 'Invoice INV-0042.pdf' })
 * ```
 *
 * The other exports are the building blocks, for custom drivers, setups and tests. None of them
 * loads the renderer: react-pdf (pdfkit, layout, fonts) loads only in the render worker.
 *
 * @module
 */
export { PdfDocument } from './document.ts'
export {
  type PdfDriver,
  type PdfDriverContext,
  type PdfDriverResult,
  reactPdfDriver,
} from './driver.ts'
export {
  bytesError,
  isPdfError,
  isPdfErrorCode,
  issue,
  MAX_ISSUES,
  PDF_ERROR_STATUS,
  PdfError,
  type PdfErrorCode,
  type PdfErrorOptions,
  type PdfProblemBody,
  pagesError,
  problemResponse,
  refused,
  registerPdfErrors,
} from './errors.ts'
export { fontsKey, MAX_FONT_BYTES, type PdfFont, readFonts } from './fonts.ts'
export { contentDisposition, type PdfResponseOptions, pdfResponse } from './http.ts'
export { renderJob } from './job.ts'
export {
  DEFAULT_LIMITS,
  LIMIT_KEYS,
  MAX_LIMITS,
  narrowLimits,
  type PdfLimits,
  resolveLimits,
} from './limits.ts'
export {
  isPdfMessageKey,
  PDF_MESSAGES,
  PDF_MESSAGES_EN,
  type PdfDetail,
  type PdfHint,
  type PdfIssueCode,
  type PdfMessageKey,
  type PdfParams,
  type PdfTextSource,
  pdfText,
} from './messages.ts'
export { formatPageNumber, PageNumber, type PageNumberProps } from './page-number.ts'
export { pdf } from './pdf.ts'
export {
  Circle,
  ClipPath,
  Defs,
  Document,
  Ellipse,
  G,
  IMAGE_PRIMITIVES,
  Image,
  ImageBackground,
  Line,
  LinearGradient,
  Link,
  Note,
  Page,
  Path,
  Polygon,
  Polyline,
  PRIMITIVES,
  RadialGradient,
  Rect,
  Stop,
  StyleSheet,
  Svg,
  TEXT_PARENTS,
  Text,
  Tspan,
  View,
} from './primitives.ts'
export { isPublicDisk } from './public-disk.ts'
export {
  errorName,
  type PoolJob,
  RenderPool,
  type RenderPoolOptions,
  sharedPool,
} from './render/pool.ts'
export type { WorkerJob, WorkerReply } from './render/protocol.ts'
export type { RenderTreeOptions, RenderTreeResult } from './render/tree.ts'
export { assertRendererVersions, installedVersions, RENDERER_VERSIONS } from './render/versions.ts'
export {
  MAX_QUEUED_IMAGES,
  PdfService,
  type PdfServiceOptions,
  type PdfTemplate,
  parseJobData,
  type QueueAccess,
  type QueueTarget,
  RENDER_JOB_NAME,
  type RenderJobData,
  type RenderOptions,
  type StoreTarget,
} from './service.ts'
export {
  CONFIG_KEY,
  DEFAULT_DRIVER,
  type FontSetting,
  LINK_SCHEMES,
  NAME_PATTERN,
  type PdfQueueSettings,
  type PdfSettings,
  resolveSettings,
} from './settings.ts'
export { RenderSlots } from './slots.ts'
export {
  componentName,
  type ExpandedDocument,
  type ExpandOptions,
  type ExpandStats,
  expandDocument,
  MAX_DEPTH,
  type PdfNode,
} from './template/expand.ts'
export {
  type DataUriResult,
  decodeDataImage,
  type ImageInfo,
  sniffImage,
} from './template/images.ts'
export { isSafeLink, MAX_LINK_LENGTH } from './template/links.ts'
export { checkProps, isStyle, MAX_PAGE_SIDE, MIN_PAGE_SIDE, UNSUPPORTED } from './template/props.ts'
export { PdfServiceToken } from './tokens.ts'
