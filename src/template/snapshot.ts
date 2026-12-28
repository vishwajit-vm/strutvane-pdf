/**
 * A plain-data copy of a prop's value, taken **before** it is checked (RFC-0032 §4).
 *
 * Why: the checks and the hand-over to the render worker (a structured clone) would otherwise
 * read the app's live objects twice. A getter or a `Proxy` (reactive state from MobX, Immer, Vue,
 * Valtio…) could return a checked value the first time and something else the second, or make
 * the clone throw. Copying once and checking the copy means what was checked is exactly what is
 * rendered, and everything that reaches the worker is clonable.
 *
 * The copy keeps functions and byte arrays as they are (the checks refuse functions; image bytes
 * are copied by the image check) and turns anything it can't copy (too deep, too large, exotic,
 * a throwing getter) into {@link UNCOPYABLE}, which no check accepts.
 *
 * @module
 */

/**
 * A value that could not be copied as plain data: an object no check accepts.
 *
 * @example
 * snapshot(new Map()) === UNCOPYABLE // true
 */
export const UNCOPYABLE: object = Object.freeze(Object.create(null) as object)

/** Deeper than any style, bookmark or size object needs. */
const MAX_DEPTH = 6
/** More entries than any style object or array prop needs. */
const MAX_ENTRIES = 1_000

/**
 * Copy a value as plain data (see the module docs).
 *
 * @example
 * snapshot({ style: [{ color: 'red' }] }) // a fresh, plain copy
 */
export function snapshot(value: unknown, depth = 0): unknown {
  try {
    return copy(value, depth)
  } catch {
    return UNCOPYABLE
  }
}

function copy(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Uint8Array) return value
  if (depth >= MAX_DEPTH) return UNCOPYABLE
  if (value instanceof Date) {
    const time = Date.prototype.getTime.call(value)
    return Number.isNaN(time) ? UNCOPYABLE : new Date(time)
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ENTRIES) return UNCOPYABLE
    return Array.from({ length: value.length }, (_, index) => copy(value[index], depth + 1))
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return UNCOPYABLE
  const keys = Object.keys(value)
  if (keys.length > MAX_ENTRIES) return UNCOPYABLE
  const record = value as Readonly<Record<string, unknown>>
  // fromEntries defines own properties, so a "__proto__" key stays a plain (refused) key.
  return Object.fromEntries(keys.map((key) => [key, copy(record[key], depth + 1)]))
}
