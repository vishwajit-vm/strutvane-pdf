/**
 * Link checks: the scheme allow-list, anchors, credentials in URLs, control-character tricks
 * (fuzzed: nothing outside the allow-list passes).
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { isSafeLink, MAX_LINK_LENGTH } from '../src/template/links.ts'

const ALL = ['https', 'http', 'mailto', 'tel']

describe('isSafeLink', () => {
  it.each([
    'https://example.com/invoices/42?x=1#y',
    'HTTPS://EXAMPLE.COM',
    'http://example.com',
    'mailto:billing@example.com',
    'tel:+441234567',
    '#totals',
  ])('allows %j', (link) => {
    expect(isSafeLink(link, ALL)).toBe(true)
  })

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'java\tscript:alert(1)',
    ' javascript:alert(1)',
    'javascript\u0000:alert(1)',
    'vbscript:x',
    'data:text/html,<script>',
    'file:///etc/passwd',
    '//evil.example/x',
    '/relative/path',
    'relative',
    'https://user:pass@example.com/', // trufflehog:ignore
    'https://bank.example@evil.example/',
    'https://',
    'https://exa mple.com',
    'https://example.com/\u2028',
    '\ufeffhttps://example.com',
    'mailto:',
    'tel:',
    '#',
    '#a b',
    `#${'a'.repeat(65)}`,
    '',
    `https://example.com/${'a'.repeat(MAX_LINK_LENGTH)}`,
  ])('refuses %j', (link) => {
    expect(isSafeLink(link, ALL)).toBe(false)
  })

  it('refuses non-strings and schemes outside the list', () => {
    for (const value of [undefined, null, 1, {}, ['https://example.com']])
      expect(isSafeLink(value, ALL)).toBe(false)
    expect(isSafeLink('http://example.com', ['https'])).toBe(false)
    expect(isSafeLink('#top', [])).toBe(true)
    expect(isSafeLink('https://example.com', [])).toBe(false)
  })

  it('passes nothing whose scheme is not allowed (fuzzed)', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 60 }), fc.string({ maxLength: 60 }), (scheme, rest) => {
        const link = `${scheme}:${rest}`
        if (isSafeLink(link, ['https'])) expect(link.toLowerCase().startsWith('https:')).toBe(true)
      }),
      { numRuns: 3000 },
    )
  })
})
