/**
 * Template expansion and checks (RFC-0032 §4).
 *
 * `render()` never hands the app's React element to react-pdf. This module first **expands** it:
 * every function component is called with its props, `memo` and `forwardRef` are unwrapped,
 * fragments and arrays are flattened. The result is a {@link PdfNode} tree of react-pdf
 * primitives with plain-data props, which the render worker turns back into elements. While it
 * walks, it **checks** every primitive: images must be PNG/JPEG bytes (never a URL, a path or a
 * function), every prop must be on the primitive's allow-list with a value of the right type
 * (`props.ts`), links must use an allowed scheme, and the element, text, depth and image budgets
 * are enforced.
 *
 * Why expand instead of letting react-pdf render components:
 * - react-pdf's reconciler prints a throwing component with `console.error`, which would put the
 *   template's data in stderr, outside the framework's redacting logger. Here a throw is caught
 *   and becomes `pdf_template_failed`, with the error as `cause`.
 * - Layout runs in a worker thread (so it can be stopped at the deadline); app components are
 *   closures over app state and can't cross a thread, plain data can.
 * - react-pdf's own node tree is internal and can change in any release; the React element tree
 *   and the primitive names are its public API, so the checks rest on those.
 *
 * Templates are plain functions of their props: hooks need React's renderer, so a component that
 * calls one is refused with a hint (load data first, then render).
 *
 * @module
 */
import type { ValidationIssue } from '@strutvane/framework/contracts'
import type { ReactNode } from 'react'
import { issue, PdfError, refused } from '../errors.ts'
import type { PdfLimits } from '../limits.ts'
import { IMAGE_PRIMITIVES, PRIMITIVES, TEXT_PARENTS } from '../primitives.ts'
import { decodeDataImage, sniffImage } from './images.ts'
import { checkProps, UNSUPPORTED } from './props.ts'
import { snapshot, UNCOPYABLE } from './snapshot.ts'

/** How deep elements may nest (components included) before the template counts as too large. */
export const MAX_DEPTH = 256

/**
 * One primitive of an expanded template: its react-pdf type, checked plain-data props (images
 * as bytes) and children. Structured-cloneable, so it crosses to the render worker.
 *
 * @example
 * const node: PdfNode = { type: 'TEXT', props: {}, children: ['Total'] }
 */
export interface PdfNode {
  readonly type: string
  readonly props: Readonly<Record<string, unknown>>
  readonly children: readonly (PdfNode | string)[]
}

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
  readonly imagePixels: number
  /** Decoded image bytes of every use together (see `limits.maxTotalImageDecodedBytes`). */
  readonly imageDecodedBytes: number
}

/**
 * An expanded, checked document.
 *
 * @example
 * const { tree, stats } = expandDocument(createElement(InvoicePdf, props), options)
 */
export interface ExpandedDocument {
  /** The `DOCUMENT` node, whose children are `PAGE` nodes. */
  readonly tree: PdfNode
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

/** Mutable counters of one expansion. */
/** One distinct image, checked: its bytes (a private copy), pixel count and decoded size. */
interface CheckedImage {
  readonly bytes: Uint8Array
  readonly pixels: number
  readonly decodedBytes: number
}

interface State {
  readonly options: ExpandOptions
  nodes: number
  textLength: number
  imageBytes: number
  imagePixels: number
  imageDecodedBytes: number
  /** One copy per image the app passed, so a logo used on every page crosses once. */
  readonly images: Map<unknown, CheckedImage>
  readonly issues: ValidationIssue[]
}

/** Where a node sits: the element path for issues, its parent's type, and whether inside an Svg. */
interface Place {
  readonly path: readonly string[]
  readonly parent: string | undefined
  readonly inSvg: boolean
}

/**
 * Expand and check a template's element (see the module docs).
 *
 * @throws PdfError `pdf_template_invalid` (not a `Document` of `Page`s, an HTML tag, a hook, an
 * async or class component), `pdf_template_failed` (a component threw), `pdf_content_refused`
 * (images, props, links, unsupported elements: every issue at once), `pdf_too_large` (a budget)
 * @example
 * const { tree } = expandDocument(createElement(InvoicePdf, { number: 'INV-1' }), { limits, schemes })
 */
export function expandDocument(root: ReactNode, options: ExpandOptions): ExpandedDocument {
  const state: State = {
    options,
    nodes: 0,
    textLength: 0,
    imageBytes: 0,
    imagePixels: 0,
    imageDecodedBytes: 0,
    images: new Map(),
    issues: [],
  }
  const out = resolve(root, { path: [], parent: undefined, inSvg: false }, 0, state)
  const roots = out.filter((node): node is PdfNode => typeof node !== 'string')
  const tree = roots[0]
  if (roots.length !== 1 || tree === undefined || tree.type !== 'DOCUMENT')
    throw invalidTemplate('The template must return exactly one <Document> element.')
  if (
    tree.children.length === 0 ||
    tree.children.some((page) => typeof page === 'string' || page.type !== 'PAGE')
  )
    throw invalidTemplate('A <Document> must contain one or more <Page> elements and nothing else.')
  if (state.issues.length > 0) throw refused(state.issues)
  return {
    tree,
    stats: {
      nodes: state.nodes,
      textLength: state.textLength,
      imageBytes: state.imageBytes,
      imagePixels: state.imagePixels,
      imageDecodedBytes: state.imageDecodedBytes,
    },
  }
}

/** Resolve any node to primitive nodes and strings. */
function resolve(node: unknown, place: Place, depth: number, state: State): (PdfNode | string)[] {
  if (depth > MAX_DEPTH) throw tooLarge(`The template nests deeper than ${MAX_DEPTH} elements.`)
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') {
    const text = String(node)
    // react-pdf drops text outside Text/Link/Note/Tspan with a console warning; drop it first.
    if (place.parent === undefined || !TEXT_PARENTS.has(place.parent)) return []
    state.textLength += text.length
    if (state.textLength > state.options.limits.maxTextLength)
      throw tooLarge(
        `The document has more than ${state.options.limits.maxTextLength} characters of text (limits.maxTextLength).`,
      )
    return [text]
  }
  if (Array.isArray(node)) {
    const out: (PdfNode | string)[] = []
    for (const child of node) out.push(...resolve(child, place, depth + 1, state))
    return out
  }
  if (!isElement(node))
    throw invalidTemplate(
      `${where(place.path)}: only elements, strings, numbers, arrays, null and booleans can be children (got ${kindOf(node)}).`,
    )
  const { type, props } = node
  if (typeof type === 'string') return [primitive(type, props, place, depth, state)]
  if (type === FRAGMENT) return resolve(props['children'], place, depth + 1, state)
  if (typeof type === 'function') {
    const name = componentName(type)
    const call = type as (props: never) => unknown
    const result = callComponent(call, props, name, place.path)
    return resolve(result, { ...place, path: [...place.path, name] }, depth + 1, state)
  }
  if (isObject(type) && type['$$typeof'] === MEMO)
    return resolve({ ...node, type: type['type'] }, place, depth + 1, state)
  if (isObject(type) && type['$$typeof'] === FORWARD_REF && typeof type['render'] === 'function') {
    const render = type['render'] as (props: unknown, ref: null) => unknown
    const name = componentName(render)
    const result = callComponent((p: unknown) => render(p, null), props, name, place.path)
    return resolve(result, { ...place, path: [...place.path, name] }, depth + 1, state)
  }
  throw invalidTemplate(
    `${where(place.path)}: context providers, lazy components, portals and other special React elements are not supported in PDF templates.`,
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
  place: Place,
  depth: number,
  state: State,
): PdfNode {
  const path = trim([...place.path, type])
  const unsupported = UNSUPPORTED.get(type)
  if (unsupported !== undefined) {
    state.issues.push(issue(path, 'unsupported_element', { name: unsupported }))
    return { type: 'VIEW', props: {}, children: [] }
  }
  if (!PRIMITIVES.has(type))
    throw invalidTemplate(
      `${where(place.path)}: <${type.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, '')}> is not a PDF element; use the primitives exported by @strutvane/pdf (Document, Page, View, Text, Image, Link, Svg…).`,
    )
  state.nodes += 1
  if (state.nodes > state.options.limits.maxNodes)
    throw tooLarge(
      `The document has more than ${state.options.limits.maxNodes} elements (limits.maxNodes).`,
    )
  const next: Record<string, unknown> = {}
  // Copy first, then check the copy: what was checked is exactly what reaches the renderer.
  for (const key of Object.keys(props)) {
    if (key === 'children' || key === 'key' || key === 'ref') continue
    next[key] = snapshot(props[key])
  }
  if (IMAGE_PRIMITIVES.has(type)) checkImage(next, path, state)
  state.issues.push(
    ...checkProps(type, next, path, { inSvg: place.inSvg, schemes: state.options.schemes }),
  )
  const children = resolve(
    props['children'],
    { path: [...place.path, type], parent: type, inSvg: place.inSvg || type === 'SVG' },
    depth + 1,
    state,
  )
  return { type, props: next, children }
}

/**
 * Replace an image's `src`/`source` with checked bytes (one copy per image the app passed), or
 * record why it was refused.
 */
function checkImage(next: Record<string, unknown>, path: readonly string[], state: State): void {
  const raw = next['src'] ?? next['source']
  delete next['source']
  delete next['src']
  const { limits } = state.options
  if (raw === undefined || raw === null) {
    state.issues.push(issue(path, 'image_missing'))
    return
  }
  // Each distinct image (by reference, or by text for a data: URL) is decoded and checked once;
  // later uses only add their pixels (the renderer decodes every use).
  let checked = state.images.get(raw)
  if (checked === undefined) {
    const fresh = readImage(raw, path, state)
    if (fresh === undefined) return
    checked = fresh
    state.images.set(raw, checked)
  }
  state.imagePixels += checked.pixels
  if (state.imagePixels > limits.maxTotalImagePixels) {
    state.issues.push(issue(path, 'images_too_many_pixels', { max: limits.maxTotalImagePixels }))
    return
  }
  state.imageDecodedBytes += checked.decodedBytes
  if (state.imageDecodedBytes > limits.maxTotalImageDecodedBytes) {
    state.issues.push(
      issue(path, 'images_too_much_decoded', { max: limits.maxTotalImageDecodedBytes }),
    )
    return
  }
  next['src'] = checked.bytes
}

/** Decode and check one image's bytes; record why when it is refused. */
function readImage(raw: unknown, path: readonly string[], state: State): CheckedImage | undefined {
  const { limits } = state.options
  let bytes: Uint8Array
  if (raw instanceof Uint8Array) {
    if (raw.byteLength > limits.maxImageBytes) {
      state.issues.push(issue(path, 'image_too_large', { max: limits.maxImageBytes }))
      return undefined
    }
    bytes = raw
  } else if (typeof raw === 'string' && raw.startsWith('data:')) {
    const decoded = decodeDataImage(raw, limits.maxImageBytes)
    if (!decoded.ok) {
      state.issues.push(
        decoded.reason === 'too_large'
          ? issue(path, 'image_too_large', { max: limits.maxImageBytes })
          : issue(path, 'image_format'),
      )
      return undefined
    }
    bytes = decoded.bytes
  } else if (raw === UNCOPYABLE) {
    // A Proxy around bytes, or another value that could not be copied as data.
    state.issues.push(issue(path, 'image_format'))
    return undefined
  } else {
    // URLs, paths, file: URLs, { uri } objects, functions, promises: anything react-pdf would
    // fetch, read or call.
    state.issues.push(issue(path, 'remote_image'))
    return undefined
  }
  const info = sniffImage(bytes)
  if (info === undefined) {
    state.issues.push(issue(path, 'image_format'))
    return undefined
  }
  const pixels = info.width * info.height
  if (pixels > limits.maxImagePixels) {
    state.issues.push(issue(path, 'image_too_many_pixels', { max: limits.maxImagePixels }))
    return undefined
  }
  state.imageBytes += bytes.byteLength
  if (state.imageBytes > limits.maxTotalImageBytes) {
    state.issues.push(issue(path, 'images_too_large', { max: limits.maxTotalImageBytes }))
    return undefined
  }
  // A copy: the app may reuse or change its buffer while the render runs.
  return { bytes: new Uint8Array(bytes), pixels, decodedBytes: info.decodedBytes }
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

/**
 * A component's name for messages, paths and logs: from its code, never from props.
 *
 * @example
 * componentName(InvoicePdf) // 'InvoicePdf'
 */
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

function invalidTemplate(message: string): PdfError {
  return new PdfError('pdf_template_invalid', { message })
}

function tooLarge(message: string): PdfError {
  return new PdfError('pdf_too_large', { message })
}
