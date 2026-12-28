/**
 * Template expansion and checks (RFC-0032 §4).
 *
 * `render()` never hands the app's React element to react-pdf. This module first **expands** it:
 * every function component is called with its props, `memo` and `forwardRef` are unwrapped,
 * fragments and arrays are flattened, so the result is a tree of react-pdf primitives only. While
 * it walks, it **checks** every primitive: images must be PNG/JPEG bytes (never a URL, a path or
 * a function), links must use an allowed scheme, `Canvas` and `layout` callbacks are refused, and
 * the element, text, depth and image budgets are enforced.
 *
 * Why expand instead of letting react-pdf render components:
 * - react-pdf's reconciler prints a throwing component with `console.error` (captured when it
 *   loads), which would put the template's data in stderr, outside the framework's redacting
 *   logger. Here a throw is caught and becomes `pdf_template_failed`, with the error as `cause`.
 * - react-pdf's own node tree is internal and can change in any release; the React element tree
 *   and the primitive names are its public API, so the checks rest on those.
 *
 * Templates are plain functions of their props: hooks need React's renderer, so a component that
 * calls one is refused with a hint (load data first, then render).
 *
 * @module
 */
import type { ValidationIssue } from '@strutvane/framework/contracts'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { issue, PdfError, refused } from '../errors.ts'
import type { PdfLimits } from '../limits.ts'
import { IMAGE_PRIMITIVES, PRIMITIVES, TEXT_PARENTS } from '../primitives.ts'
import { decodeDataImage, sniffImage } from './images.ts'
import { isSafeLink } from './links.ts'

/** How deep elements may nest (components included) before the template counts as too large. */
export const MAX_DEPTH = 256

/** The PDF limit on a page side, in points (200 inches). */
export const MAX_PAGE_SIDE = 14_400

/** The element budget of one `render` prop call (page numbers, running headers). */
export const MAX_DYNAMIC_NODES = 2_000

/**
 * What expansion needs.
 *
 * @example
 * const options: ExpandOptions = { limits: DEFAULT_LIMITS, schemes: ['https'] }
 */
export interface ExpandOptions {
  readonly limits: PdfLimits
  /** Link schemes the document may use (`config/pdf.ts` `links.schemes`). */
  readonly schemes: readonly string[]
}

/**
 * What one expansion counted, for logs and tests.
 *
 * @example
 * expanded.stats.nodes // 42
 */
export interface ExpandStats {
  readonly nodes: number
  readonly textLength: number
  readonly imageBytes: number
}

/**
 * An expanded, checked document.
 *
 * @example
 * const { element, stats } = expandDocument(createElement(InvoicePdf, props), options)
 */
export interface ExpandedDocument {
  /** A `Document` element whose tree holds react-pdf primitives only. */
  readonly element: ReactElement
  readonly stats: ExpandStats
}

const ELEMENT_TYPES = new Set([
  Symbol.for('react.transitional.element'),
  Symbol.for('react.element'),
])
const FRAGMENT = Symbol.for('react.fragment')
const MEMO = Symbol.for('react.memo')
const FORWARD_REF = Symbol.for('react.forward_ref')

/** The parts of a React element this module reads. */
interface ElementLike {
  readonly type: unknown
  readonly props: Readonly<Record<string, unknown>>
}

/** Mutable counters of one expansion (or one `render` prop call). */
interface State {
  readonly options: ExpandOptions
  readonly maxNodes: number
  nodes: number
  textLength: number
  imageBytes: number
  readonly issues: ValidationIssue[]
}

/**
 * Expand and check a template's element (see the module docs).
 *
 * @throws PdfError `pdf_template_invalid` (not a `Document` of `Page`s, an HTML tag, a hook, an
 * async or class component), `pdf_template_failed` (a component threw), `pdf_content_refused`
 * (images, links, unsupported elements: every issue at once), `pdf_too_large` (a budget)
 * @example
 * const { element } = expandDocument(createElement(InvoicePdf, { number: 'INV-1' }), { limits, schemes })
 */
export function expandDocument(root: ReactNode, options: ExpandOptions): ExpandedDocument {
  const state = newState(options, options.limits.maxNodes)
  const out = resolve(root, [], 0, state, undefined)
  const roots = out.filter((node): node is ReactElement => typeof node !== 'string')
  const documentElement = roots[0]
  if (roots.length !== 1 || documentElement === undefined || documentElement.type !== 'DOCUMENT')
    throw invalidTemplate('The template must return exactly one <Document> element.')
  const pages = childrenOf(documentElement)
  if (pages.length === 0 || pages.some((page) => typeof page === 'string' || page.type !== 'PAGE'))
    throw invalidTemplate('A <Document> must contain one or more <Page> elements and nothing else.')
  if (state.issues.length > 0) throw refused(state.issues)
  return {
    element: documentElement,
    stats: { nodes: state.nodes, textLength: state.textLength, imageBytes: state.imageBytes },
  }
}

function newState(options: ExpandOptions, maxNodes: number): State {
  return { options, maxNodes, nodes: 0, textLength: 0, imageBytes: 0, issues: [] }
}

/** Resolve any node to primitive elements and strings. */
function resolve(
  node: unknown,
  path: readonly string[],
  depth: number,
  state: State,
  parentType: string | undefined,
): (ReactElement | string)[] {
  if (depth > MAX_DEPTH) throw tooLarge(`The template nests deeper than ${MAX_DEPTH} elements.`)
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') {
    const text = String(node)
    // react-pdf drops text outside Text/Link/Note/Tspan with a console warning; drop it first.
    if (parentType === undefined || !TEXT_PARENTS.has(parentType)) return []
    state.textLength += text.length
    if (state.textLength > state.options.limits.maxTextLength)
      throw tooLarge(
        `The document has more than ${state.options.limits.maxTextLength} characters of text (limits.maxTextLength).`,
      )
    return [text]
  }
  if (Array.isArray(node)) {
    const out: (ReactElement | string)[] = []
    for (const child of node) out.push(...resolve(child, path, depth + 1, state, parentType))
    return out
  }
  if (!isElement(node))
    throw invalidTemplate(
      `${where(path)}: only elements, strings, numbers, arrays, null and booleans can be children (got ${kindOf(node)}).`,
    )
  const { type, props } = node
  if (typeof type === 'string') return [primitive(type, props, path, depth, state)]
  if (type === FRAGMENT) return resolve(props['children'], path, depth + 1, state, parentType)
  if (typeof type === 'function') {
    const name = componentName(type)
    const call = type as (props: never) => unknown
    return resolve(
      callComponent(call, props, name, path),
      [...path, name],
      depth + 1,
      state,
      parentType,
    )
  }
  if (isObject(type) && type['$$typeof'] === MEMO)
    return resolve({ ...node, type: type['type'] }, path, depth + 1, state, parentType)
  if (isObject(type) && type['$$typeof'] === FORWARD_REF && typeof type['render'] === 'function') {
    const render = type['render'] as (props: unknown, ref: null) => unknown
    const name = componentName(render)
    const result = callComponent((p: unknown) => render(p, null), props, name, path)
    return resolve(result, [...path, name], depth + 1, state, parentType)
  }
  throw invalidTemplate(
    `${where(path)}: context providers, lazy components, portals and other special React elements are not supported in PDF templates.`,
  )
}

/** Call a function component, turning every way it can fail into a package error. */
function callComponent(
  type: (props: never) => unknown,
  props: Readonly<Record<string, unknown>>,
  name: string,
  path: readonly string[],
): unknown {
  const proto: unknown = (type as { readonly prototype?: unknown }).prototype
  if (isObject(proto) && proto['isReactComponent'] !== undefined)
    throw invalidTemplate(
      `${where([...path, name])}: class components are not supported; write the template as a function of its props.`,
    )
  let result: unknown
  try {
    result = (type as (props: unknown) => unknown)(props)
  } catch (error) {
    if (error instanceof PdfError) throw error
    if (isHookError(error))
      throw invalidTemplate(
        `${where([...path, name])}: hooks are not available in PDF templates; compute values before rendering and pass them as props.`,
      )
    // The message is kept off the error (it may contain the props); the original is the cause.
    throw new PdfError('pdf_template_failed', {
      message: `The component ${name} threw while rendering.`,
      cause: error,
    })
  }
  if (isObject(result) && typeof result['then'] === 'function')
    throw invalidTemplate(
      `${where([...path, name])}: async components are not supported; load data first, then render.`,
    )
  return result
}

/** Check one primitive and rebuild it from checked props and resolved children. */
function primitive(
  type: string,
  props: Readonly<Record<string, unknown>>,
  parentPath: readonly string[],
  depth: number,
  state: State,
): ReactElement {
  const path = [...parentPath, type]
  if (!PRIMITIVES.has(type)) {
    if (type === 'CANVAS')
      state.issues.push(issue(trim(path), 'unsupported_element', { name: 'Canvas' }))
    else
      throw invalidTemplate(
        `${where(parentPath)}: <${type.slice(0, 32)}> is not a PDF element; use the primitives exported by @strutvane/pdf (Document, Page, View, Text, Image, Link, Svg…).`,
      )
  }
  state.nodes += 1
  if (state.nodes > state.maxNodes)
    throw tooLarge(`The document has more than ${state.maxNodes} elements (limits.maxNodes).`)
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || key === 'key' || key === 'ref') continue
    next[key] = value
  }
  // On an image, src/source is the picture; anywhere else react-pdf reads src (and href on any
  // element) as a link target.
  const image = IMAGE_PRIMITIVES.has(type)
  if (image) checkImage(next, path, state)
  for (const key of image ? (['href'] as const) : (['src', 'href'] as const))
    if (key in next && !isSafeLink(next[key], state.options.schemes)) {
      state.issues.push(issue(trim(path), 'unsafe_link', { schemes: schemesText(state) }))
      delete next[key]
    }
  if ('srcSet' in next || 'sizes' in next) {
    state.issues.push(issue(trim(path), 'remote_image'))
    delete next['srcSet']
    delete next['sizes']
  }
  if (typeof next['layout'] === 'function') {
    state.issues.push(issue(trim(path), 'unsupported_element', { name: 'layout' }))
    delete next['layout']
  }
  if (typeof next['render'] === 'function')
    next['render'] = dynamic(next['render'] as (args: unknown) => unknown, path, state.options)
  if (type === 'PAGE') checkPageSize(next['size'], path, state)
  const children = resolve(props['children'], path, depth + 1, state, type)
  return createElement(type, next, ...children)
}

/**
 * Replace an image's `src`/`source` with checked bytes (a `Buffer`, which react-pdf embeds
 * without caching or fetching), or record why it was refused.
 */
function checkImage(next: Record<string, unknown>, path: readonly string[], state: State): void {
  const raw = next['src'] ?? next['source']
  delete next['source']
  delete next['src']
  const { limits } = state.options
  const at = trim(path)
  let bytes: Uint8Array | undefined
  if (raw === undefined || raw === null) {
    state.issues.push(issue(at, 'image_missing'))
    return
  }
  if (raw instanceof Uint8Array) {
    if (raw.byteLength > limits.maxImageBytes) {
      state.issues.push(issue(at, 'image_too_large', { max: limits.maxImageBytes }))
      return
    }
    bytes = raw
  } else if (typeof raw === 'string' && raw.startsWith('data:')) {
    const decoded = decodeDataImage(raw, limits.maxImageBytes)
    if (!decoded.ok) {
      state.issues.push(
        decoded.reason === 'too_large'
          ? issue(at, 'image_too_large', { max: limits.maxImageBytes })
          : issue(at, 'image_format'),
      )
      return
    }
    bytes = decoded.bytes
  } else {
    // URLs, paths, file: URLs, { uri } objects, functions, promises: anything react-pdf would
    // fetch, read or call.
    state.issues.push(issue(at, 'remote_image'))
    return
  }
  const info = sniffImage(bytes)
  if (info === undefined) {
    state.issues.push(issue(at, 'image_format'))
    return
  }
  if (info.width * info.height > limits.maxImagePixels) {
    state.issues.push(issue(at, 'image_too_many_pixels', { max: limits.maxImagePixels }))
    return
  }
  state.imageBytes += bytes.byteLength
  if (state.imageBytes > limits.maxTotalImageBytes) {
    state.issues.push(issue(at, 'images_too_large', { max: limits.maxTotalImageBytes }))
    return
  }
  // A copy: the app may reuse or change its buffer while the render runs.
  next['src'] = Buffer.from(bytes)
}

function checkPageSize(size: unknown, path: readonly string[], state: State): void {
  const sides: unknown[] = Array.isArray(size)
    ? size
    : isObject(size)
      ? [size['width'], size['height']]
      : []
  if (
    sides.some(
      (side) => typeof side === 'number' && (!Number.isFinite(side) || side > MAX_PAGE_SIDE),
    )
  )
    state.issues.push(issue(trim(path), 'page_too_large', { max: MAX_PAGE_SIDE }))
}

/**
 * Wrap a `render` prop (page numbers, running headers): what it returns at layout time is
 * expanded and checked like the rest, with its own element budget. A throw becomes
 * `pdf_template_failed`; refused content is `pdf_content_refused`.
 */
function dynamic(
  render: (args: unknown) => unknown,
  path: readonly string[],
  options: ExpandOptions,
): (args: unknown) => (ReactElement | string)[] {
  return (args) => {
    let result: unknown
    try {
      result = render(args)
    } catch (error) {
      if (error instanceof PdfError) throw error
      throw new PdfError('pdf_template_failed', {
        message: `A render prop of ${path.at(-1) ?? 'an element'} threw while rendering.`,
        cause: error,
      })
    }
    const state = newState(options, Math.min(MAX_DYNAMIC_NODES, options.limits.maxNodes))
    const parent = path.at(-1)
    const out = resolve(result, path, path.length, state, parent)
    if (state.issues.length > 0) throw refused(state.issues)
    return out
  }
}

function childrenOf(element: ReactElement): (ReactElement | string)[] {
  const children = (element.props as { readonly children?: unknown }).children
  const list = Array.isArray(children) ? children : children === undefined ? [] : [children]
  return list as (ReactElement | string)[]
}

function isElement(value: unknown): value is ElementLike {
  return (
    isObject(value) && ELEMENT_TYPES.has(value['$$typeof'] as symbol) && isObject(value['props'])
  )
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return (typeof value === 'object' || typeof value === 'function') && value !== null
}

function isHookError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (/Invalid hook call/.test(error.message) || /reading '(use[A-Za-z]*|H)'/.test(error.message))
  )
}

/** A component's name for messages and paths: from its code, never from props. */
export function componentName(type: unknown): string {
  const named = type as { readonly displayName?: unknown; readonly name?: unknown }
  const raw = typeof named.displayName === 'string' ? named.displayName : named.name
  const name = typeof raw === 'string' ? raw.replace(/[^A-Za-z0-9_$.-]/g, '').slice(0, 64) : ''
  return name === '' ? 'Anonymous' : name
}

function kindOf(value: unknown): string {
  if (typeof value === 'function') return 'a function'
  if (typeof value === 'symbol') return 'a symbol'
  if (isObject(value) && typeof value['then'] === 'function') return 'a promise'
  return 'an object'
}

/** The last few path parts: enough to find the element, bounded in size. */
function trim(path: readonly string[]): string[] {
  return path.slice(-8)
}

function where(path: readonly string[]): string {
  return path.length === 0 ? 'The template' : trim(path).join(' > ')
}

function schemesText(state: State): string {
  return state.options.schemes.length === 0 ? '(none)' : state.options.schemes.join(', ')
}

function invalidTemplate(message: string): PdfError {
  return new PdfError('pdf_template_invalid', { message })
}

function tooLarge(message: string): PdfError {
  return new PdfError('pdf_too_large', { message })
}
