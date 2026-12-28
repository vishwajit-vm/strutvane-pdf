/**
 * The building blocks of a template: react-pdf's primitives, re-exported so an app imports
 * everything from `@strutvane/pdf` and never depends on the renderer directly (the package pins
 * it, RFC-0032 §3).
 *
 * Deliberately **not** re-exported:
 * - `Font`: react-pdf's font store fetches `http(s)` sources and is global to the process; fonts
 *   come from `config/pdf.ts` only (§8);
 * - `Canvas`: its `paint` callback draws with the raw PDF writer, which the checks can't see (§4);
 * - `pdf`, `renderToBuffer`, `renderToStream`, `renderToFile`: rendering goes through
 *   `pdf().render()`, which expands and checks the template first.
 *
 * @module
 */
export {
  Checkbox,
  Circle,
  ClipPath,
  Defs,
  Document,
  Ellipse,
  FieldSet,
  G,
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
  RadialGradient,
  Rect,
  Select,
  Stop,
  StyleSheet,
  Svg,
  Text,
  TextInput,
  Tspan,
  View,
} from '@react-pdf/renderer'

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
