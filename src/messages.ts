/**
 * The package's texts: every problem title, hint, detail and issue message, as `pdf.*` catalog
 * keys with ICU placeholders (`{max}`), RFC-0032 §5.6 and RFC-0003 §2 (D22).
 *
 * The provider registers {@link PDF_MESSAGES_EN} with `app.addMessages(…)` in its `register()`.
 * An app rewords a key, or translates the catalog, by adding its own catalog the same way from
 * one of its providers' `boot()` (example below): every `register()` runs before any `boot()`,
 * and for the same key and locale the catalog registered later wins, so the app's text replaces
 * the package's whatever the provider order. The framework doesn't load a `lang/<locale>/` folder
 * by itself in 0.5.x. Code never holds a sentence: it names a key and passes params, and
 * {@link pdfText} renders it, with the app's catalog when one is given and the English one
 * otherwise (an error's `message`, for logs, is always the English text).
 *
 * Key families:
 * - `pdf.<code>.title` / `pdf.<code>.hint`: each problem code without its `pdf_` prefix;
 * - `pdf.detail.<name>`: what exactly went wrong (the problem's `detail`);
 * - `pdf.hint.<name>`: a more specific hint than the code's own;
 * - `pdf.issue.<code>`: one message per issue code of `pdf_content_refused`.
 *
 * Params are limits, setting names and names of ours (an element, a prop name cleaned to
 * letters, digits and `_`): never a prop value, image bytes, a URL or a file name, because props
 * are usually personal data.
 *
 * @example
 * // One of the app's own providers: reword one key and add Portuguese.
 * import { type Application, ServiceProvider } from '@strutvane/framework'
 * import { defineMessages } from '@strutvane/framework/core'
 *
 * export class AppServiceProvider extends ServiceProvider {
 *   override boot(app: Application): void {
 *     app.addMessages(
 *       defineMessages('en', { 'pdf.too_large.title': 'This PDF is too big' }),
 *       defineMessages('pt', { 'pdf.too_large.title': 'O documento é grande demais' }),
 *     )
 *   }
 * }
 *
 * @module
 */
import {
  defineMessages,
  formatMessage,
  type MessageCatalog,
  type Messages,
} from '@strutvane/framework/core'

/**
 * Every catalog key of this package. Spelled out (not derived from the texts) so the declaration
 * build needs no inference; the compiler still checks both ways, since the texts are typed by
 * this union.
 */
export type PdfMessageKey =
  | 'pdf.invalid_config.title'
  | 'pdf.invalid_config.hint'
  | 'pdf.not_installed.title'
  | 'pdf.not_installed.hint'
  | 'pdf.template_invalid.title'
  | 'pdf.template_invalid.hint'
  | 'pdf.template_failed.title'
  | 'pdf.template_failed.hint'
  | 'pdf.content_refused.title'
  | 'pdf.content_refused.hint'
  | 'pdf.too_large.title'
  | 'pdf.too_large.hint'
  | 'pdf.timeout.title'
  | 'pdf.timeout.hint'
  | 'pdf.busy.title'
  | 'pdf.busy.hint'
  | 'pdf.render_failed.title'
  | 'pdf.render_failed.hint'
  | 'pdf.unknown_template.title'
  | 'pdf.unknown_template.hint'
  | 'pdf.invalid_target.title'
  | 'pdf.invalid_target.hint'
  | 'pdf.queue_unavailable.title'
  | 'pdf.queue_unavailable.hint'
  | 'pdf.detail.config_object'
  | 'pdf.detail.config_one_of'
  | 'pdf.detail.config_name'
  | 'pdf.detail.config_fonts'
  | 'pdf.detail.config_font'
  | 'pdf.detail.config_font_family'
  | 'pdf.detail.config_font_style'
  | 'pdf.detail.config_font_path'
  | 'pdf.detail.config_schemes'
  | 'pdf.detail.config_whole'
  | 'pdf.detail.config_whole_narrow'
  | 'pdf.detail.font_missing'
  | 'pdf.detail.font_outside'
  | 'pdf.detail.font_not_file'
  | 'pdf.detail.font_too_large'
  | 'pdf.detail.driver_name'
  | 'pdf.detail.driver_unknown'
  | 'pdf.detail.template_name'
  | 'pdf.detail.template_taken'
  | 'pdf.detail.template_root'
  | 'pdf.detail.template_pages'
  | 'pdf.detail.template_child'
  | 'pdf.detail.template_special'
  | 'pdf.detail.template_class'
  | 'pdf.detail.template_hooks'
  | 'pdf.detail.template_async'
  | 'pdf.detail.template_element'
  | 'pdf.detail.template_threw'
  | 'pdf.detail.depth'
  | 'pdf.detail.text_length'
  | 'pdf.detail.nodes'
  | 'pdf.detail.pages'
  | 'pdf.detail.bytes'
  | 'pdf.detail.memory'
  | 'pdf.detail.timeout'
  | 'pdf.detail.busy'
  | 'pdf.detail.not_pdf'
  | 'pdf.detail.worker_failed'
  | 'pdf.detail.worker_stopped'
  | 'pdf.detail.worker_handover'
  | 'pdf.detail.renderer_failed'
  | 'pdf.detail.renderer_missing'
  | 'pdf.detail.renderer_version'
  | 'pdf.detail.layout_failed'
  | 'pdf.detail.write_failed'
  | 'pdf.detail.no_page_count'
  | 'pdf.detail.image_corrupt'
  | 'pdf.detail.emoji_source'
  | 'pdf.detail.font_remote'
  | 'pdf.detail.key_unsafe'
  | 'pdf.detail.key_tenants'
  | 'pdf.detail.disk_unknown'
  | 'pdf.detail.visibility'
  | 'pdf.detail.template_unknown'
  | 'pdf.detail.template_unknown_worker'
  | 'pdf.detail.queue_images'
  | 'pdf.detail.queue_image_name'
  | 'pdf.detail.queue_props'
  | 'pdf.detail.queue_props_images'
  | 'pdf.detail.job_data'
  | 'pdf.hint.font_file'
  | 'pdf.hint.emoji_source'
  | 'pdf.hint.font_register'
  | 'pdf.hint.reinstall'
  | 'pdf.hint.renderer_version'
  | 'pdf.hint.image_resave'
  | 'pdf.hint.key_tenants'
  | 'pdf.hint.queue_props_images'
  | 'pdf.issue.invalid'
  | 'pdf.issue.remote_image'
  | 'pdf.issue.image_missing'
  | 'pdf.issue.image_format'
  | 'pdf.issue.image_too_large'
  | 'pdf.issue.image_too_many_pixels'
  | 'pdf.issue.images_too_many_pixels'
  | 'pdf.issue.images_too_much_decoded'
  | 'pdf.issue.images_too_large'
  | 'pdf.issue.image_not_found'
  | 'pdf.issue.unsafe_link'
  | 'pdf.issue.unsupported_element'
  | 'pdf.issue.unsupported_prop'
  | 'pdf.issue.invalid_prop'
  | 'pdf.issue.page_size'

/** The English texts. */
const TEXTS: Readonly<Record<PdfMessageKey, string>> = {
  'pdf.invalid_config.title': 'PDF rendering is misconfigured',
  'pdf.invalid_config.hint': 'Fix the setting named in the message in config/pdf.ts.',
  'pdf.not_installed.title': 'PDF rendering is not installed',
  'pdf.not_installed.hint':
    'List PdfServiceProvider in bootstrap/providers.ts (node strut install:pdf does it).',
  'pdf.template_invalid.title': 'The PDF template can not be rendered',
  'pdf.template_invalid.hint':
    'Templates are plain functions of their props that return a <Document> of <Page>s built from the @strutvane/pdf primitives; load data before rendering (no hooks, no async components).',
  'pdf.template_failed.title': 'The PDF template failed',
  'pdf.template_failed.hint':
    'A component of the template threw; the error is attached as the cause.',
  'pdf.content_refused.title': 'The document contains content that is not allowed',
  'pdf.content_refused.hint':
    'Fix every issue listed in issues: images must be PNG or JPEG bytes (or data: URLs), and links must use an allowed scheme.',
  'pdf.too_large.title': 'The document is too large',
  'pdf.too_large.hint':
    'Split the document, or raise the limit named in the message in config/pdf.ts limits.',
  'pdf.timeout.title': 'The document took too long to render',
  'pdf.timeout.hint':
    'Render large documents on the queue (pdf().queue()), or raise limits.timeoutMs in config/pdf.ts.',
  'pdf.busy.title': 'Too many documents are being rendered',
  'pdf.busy.hint':
    'Try again in a few seconds; heavy documents belong on the queue (pdf().queue()).',
  'pdf.render_failed.title': 'The document could not be rendered',
  'pdf.render_failed.hint':
    'Check the fonts the template names (config/pdf.ts fonts) and its images; the app log (module pdf) names the renderer error type.',
  'pdf.unknown_template.title': 'Unknown PDF template',
  'pdf.unknown_template.hint':
    "Register the template by name in a provider's boot(): pdf().template('invoice', InvoicePdf).",
  'pdf.invalid_target.title': 'The document can not be stored there',
  'pdf.invalid_target.hint':
    'Use a lowercase storage key such as invoices/inv-0042.pdf (segments of a-z, 0-9, ., _, = and -) on a disk listed in config/filesystems.ts.',
  'pdf.queue_unavailable.title': 'Queued rendering is not available',
  'pdf.queue_unavailable.hint':
    'Configure a queue (config/queue.ts) so the app binds the queue manager, or render with pdf().store() in the request.',

  // config/pdf.ts and render options
  'pdf.detail.config_object': 'config/pdf.ts: {setting} must be an object.',
  'pdf.detail.config_one_of': 'config/pdf.ts: {setting} must be one of {allowed}.',
  'pdf.detail.config_name':
    'config/pdf.ts: {setting} must be null or a lowercase name (letters, digits, _ and -).',
  'pdf.detail.config_fonts': 'config/pdf.ts: {setting} must be a list of at most {max} fonts.',
  'pdf.detail.config_font':
    'config/pdf.ts: {setting} must be an object with a family and a src, such as family Inter and src resources/fonts/Inter.ttf.',
  'pdf.detail.config_font_family':
    'config/pdf.ts: {setting} must be a family name (letters, digits, spaces, _ and -).',
  'pdf.detail.config_font_style': 'config/pdf.ts: {setting} must be normal, italic or oblique.',
  'pdf.detail.config_font_path':
    'config/pdf.ts: {setting} must be a path inside the app ending in {extensions}, such as resources/fonts/Inter.ttf.',
  'pdf.detail.config_schemes':
    'config/pdf.ts: {setting} must be a list of: {allowed} (an empty list allows only #anchors).',
  'pdf.detail.config_whole': 'config/pdf.ts: {setting} must be a whole number from {min} to {max}.',
  'pdf.detail.config_whole_narrow':
    'config/pdf.ts: {setting} must be a whole number from {min} to {max} (the configured limit).',
  'pdf.detail.font_missing': 'config/pdf.ts: {setting}: the file does not exist.',
  'pdf.detail.font_outside':
    'config/pdf.ts: {setting}: the file resolves to a place outside the app.',
  'pdf.detail.font_not_file': 'config/pdf.ts: {setting}: it is not a file.',
  'pdf.detail.font_too_large': 'config/pdf.ts: {setting}: the file is larger than {max} bytes.',
  'pdf.detail.driver_name':
    'A PDF driver needs a new lowercase name; "{name}" is invalid or taken.',
  'pdf.detail.driver_unknown': 'The PDF driver "{name}" is not registered.',
  'pdf.detail.template_name':
    'A PDF template needs a lowercase name (letters, digits, _ and -) and a function.',
  'pdf.detail.template_taken': 'Another template is already registered as "{name}".',

  // the template
  'pdf.detail.template_root': 'The template must return exactly one <Document> element.',
  'pdf.detail.template_pages':
    'A <Document> must contain one or more <Page> elements and nothing else.',
  'pdf.detail.template_child':
    '{where}: only elements, strings, numbers, arrays, null and booleans can be children (got {kind}).',
  'pdf.detail.template_special':
    '{where}: context providers, lazy components, portals and other special React elements are not supported in PDF templates.',
  'pdf.detail.template_class':
    '{where}: class components are not supported; write the template as a function of its props.',
  'pdf.detail.template_hooks':
    '{where}: hooks are not available in PDF templates; compute values before rendering and pass them as props.',
  'pdf.detail.template_async':
    '{where}: async components are not supported; load data first, then render.',
  'pdf.detail.template_element':
    '{where}: <{type}> is not a PDF element; use the primitives exported by @strutvane/pdf (Document, Page, View, Text, Image, Link, Svg…).',
  'pdf.detail.template_threw': 'The component {name} threw while rendering.',

  // limits
  'pdf.detail.depth': 'The template nests deeper than {max} elements.',
  'pdf.detail.text_length':
    'The document has more than {max} characters of text (limits.maxTextLength).',
  'pdf.detail.nodes': 'The document has more than {max} elements (limits.maxNodes).',
  'pdf.detail.pages': 'The document has more than {max} pages (limits.maxPages).',
  'pdf.detail.bytes': 'The document is larger than {max} bytes (limits.maxBytes).',
  'pdf.detail.memory': 'Rendering the document needed more than {max} MiB (limits.maxMemoryMb).',
  'pdf.detail.timeout': 'The document took longer than {max} ms to render (limits.timeoutMs).',
  'pdf.detail.busy':
    'All {max} render slots are busy and {queued} renders are waiting (limits.maxConcurrent, limits.maxQueued).',

  // the renderer
  'pdf.detail.not_pdf': 'The driver {driver} returned something that is not a PDF.',
  'pdf.detail.worker_failed': 'The render worker failed.',
  'pdf.detail.worker_stopped': 'The render worker stopped.',
  'pdf.detail.worker_handover': 'The document could not be handed to the render worker.',
  'pdf.detail.renderer_failed': 'The renderer failed ({error}).',
  'pdf.detail.renderer_missing': 'The renderer packages could not be found.',
  'pdf.detail.renderer_version':
    '{name} {found} is installed, but @strutvane/pdf was checked against {expected}.',
  'pdf.detail.layout_failed': 'The renderer failed to lay out the document.',
  'pdf.detail.write_failed': 'The renderer failed while writing the document.',
  'pdf.detail.no_page_count':
    'The renderer did not report a page count, so the page limit cannot be checked.',
  'pdf.detail.image_corrupt': 'An image’s data is larger than its header says, or corrupt.',
  'pdf.detail.emoji_source':
    'An emoji source is registered with react-pdf; it would fetch images while rendering.',
  'pdf.detail.font_remote':
    'The font family {family} was registered from a URL or a path; it would be read while rendering.',

  // storage and the queue
  'pdf.detail.key_unsafe': 'The storage key is not a safe key.',
  'pdf.detail.key_tenants': 'Outside a tenant context, keys under the tenants folder are refused.',
  'pdf.detail.disk_unknown': 'The storage disk "{disk}" is not configured.',
  'pdf.detail.visibility': 'visibility must be private or public.',
  'pdf.detail.template_unknown': 'No PDF template is registered as "{name}".',
  'pdf.detail.template_unknown_worker': 'No PDF template is registered as "{name}" on this worker.',
  'pdf.detail.queue_images': 'A queued render may load at most {max} images.',
  'pdf.detail.queue_image_name': 'Image names are identifiers (letters, digits and _).',
  'pdf.detail.queue_props':
    'Queued props must be plain JSON data (objects, arrays, strings, numbers, booleans, null) without secrets; images go in images as storage keys.',
  'pdf.detail.queue_props_images':
    'Queued props already have an images key, which the images of the target would replace.',
  'pdf.detail.job_data': 'The queued PDF job data has an unknown shape.',

  // specific hints
  'pdf.hint.font_file':
    'Put the font file inside the app (for example resources/fonts/) and list its path relative to the app root.',
  'pdf.hint.emoji_source':
    'Remove the Font.registerEmojiSource() call: @strutvane/pdf never fetches while rendering.',
  'pdf.hint.font_register':
    'List fonts in config/pdf.ts fonts instead of calling Font.register() directly.',
  'pdf.hint.reinstall':
    'Reinstall the app (npm ci): @strutvane/pdf depends on exact @react-pdf/* versions.',
  'pdf.hint.renderer_version':
    'Reinstall so {name}@{expected} is used (npm ls {name} shows who pulls another version), or upgrade @strutvane/pdf.',
  'pdf.hint.image_resave': 'Re-save the image with an ordinary editor, or pass a JPEG.',
  'pdf.hint.key_tenants':
    'Run the work inside the tenant (runWithTenant) and use the key relative to its folder.',
  'pdf.hint.queue_props_images':
    'Rename the prop, or leave target.images out and pass the images some other way.',

  // issues of pdf_content_refused
  'pdf.issue.invalid': 'This part of the document is not allowed.',
  'pdf.issue.remote_image': 'Images must be PNG or JPEG bytes or data: URLs; nothing is fetched.',
  'pdf.issue.image_missing': 'This image has no source.',
  'pdf.issue.image_format': 'This image is not a valid PNG or JPEG.',
  'pdf.issue.image_too_large': 'An image may have at most {max} bytes.',
  'pdf.issue.image_too_many_pixels': 'An image may have at most {max} pixels.',
  'pdf.issue.images_too_many_pixels': 'All image uses together may have at most {max} pixels.',
  'pdf.issue.images_too_much_decoded':
    'All image uses together may decode to at most {max} bytes (a PNG decodes to its full pixel size, whatever its file size).',
  'pdf.issue.images_too_large': 'All images together may have at most {max} bytes.',
  'pdf.issue.image_not_found': 'This image does not exist.',
  'pdf.issue.unsafe_link': 'Links must use one of the schemes {schemes}, or point to an #anchor.',
  'pdf.issue.unsupported_element': 'The element {name} is not supported.',
  'pdf.issue.unsupported_prop': 'The prop {name} is not supported on this element.',
  'pdf.issue.invalid_prop': 'The value of {name} is not allowed.',
  'pdf.issue.page_size': 'A page size is a name such as A4, or sides from {min} to {max} points.',
}

/**
 * The English texts, by catalog key.
 *
 * @example
 * PDF_MESSAGES['pdf.too_large.title'] // 'The document is too large'
 */
export const PDF_MESSAGES: Readonly<Record<PdfMessageKey, string>> = Object.freeze(TEXTS)

/** The part after `prefix` of the keys that start with it. */
type Suffix<K, P extends string> = K extends `${P}${infer N}` ? N : never

/**
 * A detail name (`pdf.detail.<name>`).
 *
 * @example
 * const detail: PdfDetail = 'pages'
 */
export type PdfDetail = Suffix<PdfMessageKey, 'pdf.detail.'>

/**
 * A specific hint name (`pdf.hint.<name>`).
 *
 * @example
 * const hint: PdfHint = 'reinstall'
 */
export type PdfHint = Suffix<PdfMessageKey, 'pdf.hint.'>

/**
 * An issue code of `pdf_content_refused` (`pdf.issue.<code>`).
 *
 * @example
 * const code: PdfIssueCode = 'remote_image'
 */
export type PdfIssueCode = Suffix<PdfMessageKey, 'pdf.issue.'>

/**
 * Params rendered into a text: numbers (limits) and short strings of ours.
 *
 * @example
 * const params: PdfParams = { max: 500 }
 */
export type PdfParams = Readonly<Record<string, string | number>>

/**
 * The catalog in the framework's form, for `app.addMessages(…)`.
 *
 * @example
 * app.addMessages(PDF_MESSAGES_EN)
 */
export const PDF_MESSAGES_EN: MessageCatalog = defineMessages('en', { ...PDF_MESSAGES })

/**
 * Where an app's texts come from: its message resolver and the locale to render in.
 *
 * @example
 * const via: PdfTextSource = { messages: app.make(MessagesToken), locale: 'pt-BR' }
 */
export interface PdfTextSource {
  readonly messages?: Messages
  readonly locale?: string
  /**
   * Problem bodies only: show a server error's specific detail and hint to the client. Off by
   * default (they name config paths, disks and renderer versions, which are for the operator;
   * `error.message` keeps them for the log); the provider turns it on when `app.debug` is true.
   */
  readonly verbose?: boolean
}

/**
 * Render one of the package's texts: from `source.messages` (the app's catalog, which may reword
 * it) in `source.locale` when given, else the English text. Never throws, and a key no catalog
 * knows renders as the key itself (visible, never empty).
 *
 * @example
 * pdfText('pdf.detail.pages', { max: 500 }) // 'The document has more than 500 pages (limits.maxPages).'
 */
export function pdfText(key: string, params: PdfParams = {}, source: PdfTextSource = {}): string {
  const { messages, locale } = source
  if (messages !== undefined) {
    const lookup = locale === undefined ? {} : { locale }
    if (messages.has(key, lookup)) return messages.format(key, params, lookup)
  }
  const template: string | undefined = Object.hasOwn(PDF_MESSAGES, key)
    ? PDF_MESSAGES[key as PdfMessageKey]
    : undefined
  return template === undefined ? key : formatMessage(template, params, 'en').text
}

/**
 * Is `key` one of the package's detail, hint or issue keys? (A worker's reply names keys; the
 * pool keeps only keys it knows.)
 *
 * @example
 * isPdfMessageKey('pdf.detail.pages') // true
 */
export function isPdfMessageKey(key: unknown): key is PdfMessageKey {
  return typeof key === 'string' && Object.hasOwn(PDF_MESSAGES, key)
}
