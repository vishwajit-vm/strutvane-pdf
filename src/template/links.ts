/**
 * Link checks (RFC-0032 §4): a link in a PDF becomes a URI action that a reader may open with
 * one click, so only schemes from an allow-list pass (`https`, `http`, `mailto`, `tel` by
 * default), plus internal `#anchors`. `javascript:`, `file:`, `data:`, relative paths and
 * anything with control characters or spaces is refused.
 *
 * @module
 */

/** The longest link accepted. */
export const MAX_LINK_LENGTH = 2048

/** An internal anchor (`<Link src="#totals">` with `<View id="totals">`). */
const ANCHOR = /^#[A-Za-z0-9_-]{1,64}$/

/** A scheme, as URL parsing would read it: a letter, then letters, digits, `+`, `-`, `.`. */
const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/

/**
 * Is `value` a link the document may carry?
 *
 * @example
 * isSafeLink('https://example.com/invoices/42', ['https']) // true
 * isSafeLink('javascript:alert(1)', ['https', 'http'])     // false
 */
export function isSafeLink(value: unknown, schemes: readonly string[]): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_LINK_LENGTH)
    return false
  // Readers and URL parsers strip or reinterpret these, which is how `java\tscript:` sneaks past
  // a naive check; a link never needs them.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  if (/[\u0000-\u0020\u007f-\u009f\u2028\u2029\ufeff]/.test(value)) return false
  if (value.startsWith('#')) return ANCHOR.test(value)
  const scheme = SCHEME.exec(value)?.[1]?.toLowerCase()
  if (scheme === undefined || !schemes.includes(scheme)) return false
  if (scheme === 'http' || scheme === 'https') {
    // A web link must parse as a URL with a host, and carry no credentials (a phishing staple:
    // https://bank.example@evil.example/).
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return url.hostname !== '' && url.username === '' && url.password === ''
  }
  // mailto: and tel: need something after the colon.
  return value.length > scheme.length + 1
}
