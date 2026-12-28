/**
 * Prop allow-lists (RFC-0032 §4): which props each primitive may carry, and what each value may
 * be. Anything else is refused.
 *
 * Why an allow-list: react-pdf passes many props straight to pdfkit, and pdfkit writes some of
 * them into the PDF unescaped. A plain JavaScript string becomes a PDF *name* (`/UseNone`), a
 * non-string form value becomes a raw PDF object, and a form field's `format` is pasted into
 * JavaScript. A template's props often carry data (a currency symbol from a team's settings, a
 * customer's name), so a value that reaches one of those places can add actions, scripts or
 * launch commands to the file. Checking known props by type, and refusing every other prop,
 * closes the whole class instead of the gadgets known today.
 *
 * Interactive forms (`FieldSet`, `TextInput`, `Select`, `Checkbox`, `List`), `Canvas` and SVG
 * `Marker` are not supported in 0.1, and neither are callback props (`render`, `layout`,
 * `hyphenationCallback`): page numbers come from {@link PageNumber}'s `pageNumberFormat`.
 *
 * @module
 */
import type { ValidationIssue } from '@strutvane/framework/contracts'
import { issue } from '../errors.ts'
import { isSafeLink } from './links.ts'
import { UNCOPYABLE } from './snapshot.ts'

/** A check of one prop value: `true` when the value is acceptable. */
type Check = (value: unknown) => boolean

/** The largest page side, in points (200 inches, the PDF limit). */
export const MAX_PAGE_SIDE = 14_400

/** The smallest page side, in points (half an inch): a tiny page turns any text into a page flood. */
export const MIN_PAGE_SIDE = 36

/** Element types refused in 0.1, with the name the issue shows. */
export const UNSUPPORTED: ReadonlyMap<string, string> = new Map([
  ['CANVAS', 'Canvas'],
  ['FIELD_SET', 'FieldSet'],
  ['TEXT_INPUT', 'TextInput'],
  ['SELECT', 'Select'],
  ['CHECKBOX', 'Checkbox'],
  ['LIST', 'List'],
  ['MARKER', 'Marker'],
])

/** Anchor and element ids (`<View id="totals">`, `<Link src="#totals">`, `url(#gradient)`). */
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/** A named page size (`A4`, `LETTER`, `4A0`, `RA2`); react-pdf only looks names up. */
const PAGE_NAME = /^[0-9]?[A-Za-z]{1,9}[0-9]{0,2}$/

/** BCP 47-shaped language tag. */
const LANGUAGE = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/

/**
 * Characters SVG geometry, colours and transforms need (`M10 20L30,40Z`, `rgb(1, 2, 3)`,
 * `#fff`, `url(#g)`, `translate(10 20) rotate(45)`, `50%`): nothing that can close a PDF string,
 * start a name or a dictionary.
 */
const SVG_VALUE = /^[A-Za-z0-9\s#%(),.+\-_]*$/

/** Characters a style string may hold: anything printable but PDF delimiters and backslashes. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
const STYLE_STRING = /^[^\u0000-\u001f\u007f<>[\]{}\\/]*$/u

const finite: Check = (value) => typeof value === 'number' && Number.isFinite(value)
const bool: Check = (value) => typeof value === 'boolean'
const text =
  (max: number): Check =>
  (value) =>
    typeof value === 'string' && value.length <= max
const oneOf =
  (...values: readonly string[]): Check =>
  (value) =>
    typeof value === 'string' && values.includes(value)
const whole =
  (min: number, max: number): Check =>
  (value) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const id: Check = (value) => typeof value === 'string' && ID.test(value)
const date: Check = (value) => value instanceof Date && Number.isFinite(value.getTime())
const svgValue =
  (max: number): Check =>
  (value) =>
    finite(value) || (typeof value === 'string' && value.length <= max && SVG_VALUE.test(value))

/** A style value: a short string without delimiters, a finite number, a boolean or nothing. */
function styleValue(value: unknown): boolean {
  if (value === null || value === undefined || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.length <= 500 && STYLE_STRING.test(value)
  if (Array.isArray(value))
    return value.length <= 32 && value.every((item) => typeof item !== 'object' && styleValue(item))
  return false
}

/**
 * A style: a plain object of camelCase keys (or an `@media` block of one) with
 * {@link styleValue}s, or a list of those (`StyleSheet.create` results, `[base, extra]`).
 */
export function isStyle(value: unknown, depth = 0): boolean {
  if (value === null || value === undefined) return true
  if (Array.isArray(value))
    return depth === 0 && value.length <= 16 && value.every((item) => isStyle(item, 1))
  if (!isPlain(value)) return false
  const entries = Object.entries(value)
  if (entries.length > 200) return false
  return entries.every(([key, item]) =>
    key.startsWith('@media ')
      ? depth < 2 && key.length <= 100 && STYLE_STRING.test(key) && isStyle(item, 2)
      : /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key) && styleValue(item),
  )
}

/** A plain object (never the marker for a value that could not be copied). */
function isPlain(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || value === UNCOPYABLE) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const side: Check = (value) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= MIN_PAGE_SIDE &&
  value <= MAX_PAGE_SIDE

/** A page size: a name, a number of points, `[width, height]` or `{ width, height }` in points. */
function pageSize(value: unknown): boolean {
  if (typeof value === 'string') return PAGE_NAME.test(value)
  if (typeof value === 'number') return side(value)
  if (Array.isArray(value)) return value.length === 2 && value.every(side)
  if (!isPlain(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 2 &&
    keys.includes('width') &&
    keys.includes('height') &&
    side(value['width']) &&
    side(value['height'])
  )
}

function bookmark(value: unknown): boolean {
  if (typeof value === 'string') return value.length <= 500
  if (!isPlain(value)) return false
  return Object.entries(value).every(([key, item]) =>
    key === 'title'
      ? typeof item === 'string' && item.length <= 500
      : (key === 'fit' || key === 'expanded') && typeof item === 'boolean',
  )
}

/** `Page {pageNumber} of {totalPages}`: text with those two placeholders only. */
function pageNumberFormat(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= 200 &&
    (value.match(/\{[^}]*\}/g) ?? []).every((part) =>
      ['{pageNumber}', '{totalPages}', '{subPageNumber}', '{subPageTotalPages}'].includes(part),
    )
  )
}

const BOX: Readonly<Record<string, Check>> = {
  style: isStyle,
  debug: bool,
  fixed: bool,
  wrap: bool,
  break: bool,
  minPresenceAhead: whole(0, MAX_PAGE_SIDE),
  id,
  bookmark,
}

const SVG_ATTRIBUTES: Readonly<Record<string, Check>> = Object.fromEntries([
  ['style', isStyle],
  ['id', id],
  ...[
    'x',
    'y',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'fx',
    'fy',
    'width',
    'height',
    'offset',
    'opacity',
    'strokeWidth',
    'strokeDashoffset',
    'strokeMiterlimit',
    'strokeOpacity',
    'fillOpacity',
    'stopOpacity',
    'fontSize',
    'fontWeight',
    'letterSpacing',
  ].map((name) => [name, svgValue(64)] as const),
  ...[
    'fill',
    'stroke',
    'color',
    'stopColor',
    'strokeDasharray',
    'strokeLinecap',
    'strokeLinejoin',
    'fillRule',
    'clipRule',
    'clipPath',
    'transform',
    'gradientTransform',
    'gradientUnits',
    'visibility',
    'textAnchor',
    'dominantBaseline',
    'fontFamily',
    'fontStyle',
    'viewBox',
    'preserveAspectRatio',
  ].map((name) => [name, svgValue(500)] as const),
  ['d', svgValue(200_000)],
  ['points', svgValue(200_000)],
])

const IMAGE: Readonly<Record<string, Check>> = {
  style: isStyle,
  debug: bool,
  fixed: bool,
  wrap: bool,
  break: bool,
  id,
  bookmark,
  // Inside an Svg, an image is placed with these.
  x: finite,
  y: finite,
  width: finite,
  height: finite,
  // src and source are replaced by checked bytes before these checks run.
  src: () => true,
}

const LINK_PROPS = ['src', 'href'] as const

/** Allowed props per primitive (outside an Svg; SVG children use {@link SVG_ATTRIBUTES}). */
const ALLOWED: Readonly<Record<string, Readonly<Record<string, Check>>>> = {
  DOCUMENT: {
    title: text(1000),
    author: text(1000),
    subject: text(1000),
    keywords: text(1000),
    creator: text(1000),
    producer: text(1000),
    language: (value) => typeof value === 'string' && LANGUAGE.test(value),
    pdfVersion: oneOf('1.3', '1.4', '1.5', '1.6', '1.7', '1.7ext3'),
    pageMode: oneOf('useNone', 'useOutlines', 'useThumbs', 'fullScreen', 'useOC', 'useAttachments'),
    pageLayout: oneOf(
      'singlePage',
      'oneColumn',
      'twoColumnLeft',
      'twoColumnRight',
      'twoPageLeft',
      'twoPageRight',
    ),
    creationDate: date,
    modificationDate: date,
  },
  PAGE: { ...BOX, size: pageSize, orientation: oneOf('portrait', 'landscape') },
  VIEW: BOX,
  TEXT: { ...BOX, orphans: whole(0, 100), widows: whole(0, 100), pageNumberFormat },
  LINK: BOX,
  NOTE: { style: isStyle, fixed: bool },
  IMAGE,
  IMAGE_BACKGROUND: IMAGE,
  SVG: {
    style: isStyle,
    debug: bool,
    fixed: bool,
    wrap: bool,
    id,
    width: svgValue(64),
    height: svgValue(64),
    viewBox: svgValue(200),
    preserveAspectRatio: svgValue(64),
  },
}

/** Primitives that carry a link in `src` / `href` (react-pdf reads both as link targets). */
const LINKED: ReadonlySet<string> = new Set(['TEXT', 'LINK'])

/** SVG text inside an Svg also takes text props. */
const SVG_TEXT: Readonly<Record<string, Check>> = { ...SVG_ATTRIBUTES, ...ALLOWED['TEXT'] }

/**
 * Check one primitive's props (without `children`, `key` and `ref`). Every refused prop is
 * removed from `props` and reported.
 *
 * @example
 * const issues = checkProps('TEXT', props, path, { inSvg: false, schemes: ['https'] })
 */
export function checkProps(
  type: string,
  props: Record<string, unknown>,
  path: readonly string[],
  context: { readonly inSvg: boolean; readonly schemes: readonly string[] },
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const allowed =
    type === 'TEXT' && context.inSvg
      ? SVG_TEXT
      : type === 'IMAGE' || type === 'SVG' || !context.inSvg
        ? ALLOWED[type]
        : SVG_ATTRIBUTES
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined) {
      delete props[name]
      continue
    }
    if (LINKED.has(type) && (LINK_PROPS as readonly string[]).includes(name)) {
      if (!isSafeLink(value, context.schemes)) {
        issues.push(
          issue(path, 'unsafe_link', {
            schemes: context.schemes.length === 0 ? '(none)' : context.schemes.join(', '),
          }),
        )
        delete props[name]
      }
      continue
    }
    const check = allowed?.[name]
    if (check === undefined) {
      issues.push(issue(path, 'unsupported_prop', { name: propName(name) }))
      delete props[name]
    } else if (!check(value)) {
      issues.push(
        name === 'size' && type === 'PAGE'
          ? issue(path, 'page_size', { min: MIN_PAGE_SIDE, max: MAX_PAGE_SIDE })
          : issue(path, 'invalid_prop', { name: propName(name) }),
      )
      delete props[name]
    }
  }
  return issues
}

/** A prop name for a message: it may come from spread data, so it is trimmed and cleaned. */
function propName(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9_]/g, '').slice(0, 32)
  return clean === '' ? '(unnamed)' : clean
}
