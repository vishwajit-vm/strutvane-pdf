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
 * The other exports are the building blocks, for custom drivers, setups and tests.
 *
 * @module
 */
export { PdfDocument } from './document.ts'
export {
  bytesError,
  type PdfDriver,
  type PdfDriverContext,
  type PdfDriverResult,
  pagesError,
  reactPdfDriver,
} from './driver.ts'
export {
  ISSUE_MESSAGES,
  isPdfError,
  issue,
  MAX_ISSUES,
  PdfError,
  type PdfErrorCode,
  type PdfProblem,
  type PdfProblemBody,
  PROBLEMS,
  problemResponse,
  refused,
  registerPdfErrors,
} from './errors.ts'
export { assertNoFetchingFonts, MAX_FONT_BYTES, registerFonts } from './fonts.ts'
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
export { pdf } from './pdf.ts'
export {
  Checkbox,
  Circle,
  ClipPath,
  Defs,
  Document,
  Ellipse,
  FieldSet,
  G,
  IMAGE_PRIMITIVES,
  Image,
  ImageBackground,
  Line,
  LinearGradient,
  Link,
  List,
  Marker,
  Note,
  Page,
  Path,
  Polygon,
  Polyline,
  PRIMITIVES,
  RadialGradient,
  Rect,
  Select,
  Stop,
  StyleSheet,
  Svg,
  TEXT_PARENTS,
  Text,
  TextInput,
  Tspan,
  View,
} from './primitives.ts'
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
  MAX_DYNAMIC_NODES,
  MAX_PAGE_SIDE,
} from './template/expand.ts'
export {
  type DataUriResult,
  decodeDataImage,
  type ImageInfo,
  sniffImage,
} from './template/images.ts'
export { isSafeLink, MAX_LINK_LENGTH } from './template/links.ts'
export { PdfServiceToken } from './tokens.ts'
