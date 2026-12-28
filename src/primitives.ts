/**
 * The building blocks of a template: react-pdf's primitives, re-exported so an app imports
 * everything from `@strutvane/pdf` and never depends on the renderer directly (the package pins
 * it, RFC-0032 §3).
 *
 * They come from `@react-pdf/primitives` (plain element type names), not `@react-pdf/renderer`:
 * importing the renderer would load pdfkit, the layout engine, the reconciler and react-pdf's
 * global `Font` store into the app's thread, where nothing renders. Only the render worker loads
 * them (RFC-0032 §4, §14 Q2). The types still come from the renderer (type-only, erased).
 *
 * Deliberately **not** re-exported:
 * - `Font`: react-pdf's font store fetches `http(s)` sources and is global to the process; fonts
 *   come from `config/pdf.ts` only (§8);
 * - `Canvas`, `Checkbox`, `FieldSet`, `List`, `Select`, `TextInput`, `Marker`: callbacks that
 *   draw with the raw PDF writer, or form fields whose props are written into the file as
 *   actions; the checks refuse them (`template/props.ts`, §4);
 * - `pdf`, `renderToBuffer`, `renderToStream`, `renderToFile`: rendering goes through
 *   `pdf().render()`, which expands and checks the template first.
 *
 * @module
 */
import * as primitive from '@react-pdf/primitives'
import type * as Renderer from '@react-pdf/renderer'

// Each component is react-pdf's own value (an element type name such as 'DOCUMENT'), typed as
// react-pdf types it, so JSX and createElement check their props.
/** react-pdf's `Circle`. */
export const Circle: typeof Renderer.Circle = primitive.Circle as unknown as typeof Renderer.Circle
/** react-pdf's `ClipPath`. */
export const ClipPath: typeof Renderer.ClipPath =
  primitive.ClipPath as unknown as typeof Renderer.ClipPath
/** react-pdf's `Defs`. */
export const Defs: typeof Renderer.Defs = primitive.Defs as unknown as typeof Renderer.Defs
/** react-pdf's `Document`. */
export const Document: typeof Renderer.Document =
  primitive.Document as unknown as typeof Renderer.Document
/** react-pdf's `Ellipse`. */
export const Ellipse: typeof Renderer.Ellipse =
  primitive.Ellipse as unknown as typeof Renderer.Ellipse
/** react-pdf's `G`. */
export const G: typeof Renderer.G = primitive.G as unknown as typeof Renderer.G
/** react-pdf's `Image`. */
export const Image: typeof Renderer.Image = primitive.Image as unknown as typeof Renderer.Image
/** react-pdf's `ImageBackground`. */
export const ImageBackground: typeof Renderer.ImageBackground =
  primitive.ImageBackground as unknown as typeof Renderer.ImageBackground
/** react-pdf's `Line`. */
export const Line: typeof Renderer.Line = primitive.Line as unknown as typeof Renderer.Line
/** react-pdf's `LinearGradient`. */
export const LinearGradient: typeof Renderer.LinearGradient =
  primitive.LinearGradient as unknown as typeof Renderer.LinearGradient
/** react-pdf's `Link`. */
export const Link: typeof Renderer.Link = primitive.Link as unknown as typeof Renderer.Link
/** react-pdf's `Note`. */
export const Note: typeof Renderer.Note = primitive.Note as unknown as typeof Renderer.Note
/** react-pdf's `Page`. */
export const Page: typeof Renderer.Page = primitive.Page as unknown as typeof Renderer.Page
/** react-pdf's `Path`. */
export const Path: typeof Renderer.Path = primitive.Path as unknown as typeof Renderer.Path
/** react-pdf's `Polygon`. */
export const Polygon: typeof Renderer.Polygon =
  primitive.Polygon as unknown as typeof Renderer.Polygon
/** react-pdf's `Polyline`. */
export const Polyline: typeof Renderer.Polyline =
  primitive.Polyline as unknown as typeof Renderer.Polyline
/** react-pdf's `RadialGradient`. */
export const RadialGradient: typeof Renderer.RadialGradient =
  primitive.RadialGradient as unknown as typeof Renderer.RadialGradient
/** react-pdf's `Rect`. */
export const Rect: typeof Renderer.Rect = primitive.Rect as unknown as typeof Renderer.Rect
/** react-pdf's `Stop`. */
export const Stop: typeof Renderer.Stop = primitive.Stop as unknown as typeof Renderer.Stop
/** react-pdf's `Svg`. */
export const Svg: typeof Renderer.Svg = primitive.Svg as unknown as typeof Renderer.Svg
/** react-pdf's `Text`. */
export const Text: typeof Renderer.Text = primitive.Text as unknown as typeof Renderer.Text
/** react-pdf's `Tspan`. */
export const Tspan: typeof Renderer.Tspan = primitive.Tspan as unknown as typeof Renderer.Tspan
/** react-pdf's `View`. */
export const View: typeof Renderer.View = primitive.View as unknown as typeof Renderer.View

/**
 * `StyleSheet.create(styles)` returns `styles` (react-pdf's own is the same identity function,
 * defined here so the app's thread never loads the renderer).
 *
 * @example
 * const styles = StyleSheet.create({ page: { padding: 40 } })
 */
export const StyleSheet: typeof Renderer.StyleSheet = { create: (styles) => styles }

/**
 * The primitive element types a template may produce (react-pdf's internal names, which are the
 * values of the components above). `CANVAS` is missing on purpose.
 *
 * @example
 * PRIMITIVES.has('PAGE') // true
 */
export const PRIMITIVES: ReadonlySet<string> = new Set([
  'DOCUMENT',
  'PAGE',
  'VIEW',
  'TEXT',
  'LINK',
  'NOTE',
  'IMAGE',
  'IMAGE_BACKGROUND',
  'SVG',
  'G',
  'PATH',
  'RECT',
  'LINE',
  'CIRCLE',
  'ELLIPSE',
  'POLYGON',
  'POLYLINE',
  'TSPAN',
  'DEFS',
  'STOP',
  'CLIP_PATH',
  'LINEAR_GRADIENT',
  'RADIAL_GRADIENT',
  'MARKER',
  'FIELD_SET',
  'TEXT_INPUT',
  'SELECT',
  'CHECKBOX',
  'LIST',
])

/** Primitives whose string children are text (react-pdf drops strings anywhere else). */
export const TEXT_PARENTS: ReadonlySet<string> = new Set(['TEXT', 'LINK', 'NOTE', 'TSPAN'])

/** Primitives that carry an image source. */
export const IMAGE_PRIMITIVES: ReadonlySet<string> = new Set(['IMAGE', 'IMAGE_BACKGROUND'])
