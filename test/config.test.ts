/**
 * `config/pdf.ts` and limits: defaults, every refusal names the setting, unknown keys refused,
 * per-render limits can only be lowered.
 */
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { DEFAULT_LIMITS, MAX_LIMITS, narrowLimits, resolveLimits } from '../src/limits.ts'
import {
  DEFAULT_QUEUE_TIMEOUT_SECONDS,
  LINK_SCHEMES,
  MAX_FONTS,
  resolveSettings,
} from '../src/settings.ts'

function refusal(fn: () => unknown): PdfError {
  try {
    fn()
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

describe('resolveSettings', () => {
  it('has safe defaults', () => {
    for (const input of [undefined, null, {}]) {
      const settings = resolveSettings(input)
      expect(settings.driver).toBe('react-pdf')
      expect(settings.disk).toBeNull()
      expect(settings.fonts).toEqual([])
      expect(settings.links.schemes).toEqual(LINK_SCHEMES)
      expect(settings.limits).toEqual(DEFAULT_LIMITS)
      expect(settings.queue).toEqual({ connection: null, queue: null, tries: 3, timeout: 80 })
      expect(Object.isFrozen(settings)).toBe(true)
    }
  })

  it('gives the queue job time to outlast the render', () => {
    // The default fits the framework's default retryAfter (90 s) with its 5 s margin.
    expect(DEFAULT_QUEUE_TIMEOUT_SECONDS + 5).toBeLessThan(90)
    expect(resolveSettings({ limits: { timeoutMs: 50_000 } }).queue.timeout).toBe(80)
    expect(resolveSettings({ limits: { timeoutMs: 51_000 } }).queue.timeout).toBe(81)
    expect(resolveSettings({ limits: { timeoutMs: 200_000 } }).queue.timeout).toBe(230)
    expect(resolveSettings({ limits: { timeoutMs: 600_000 } }).queue.timeout).toBe(630)
    expect(
      resolveSettings({ limits: { timeoutMs: 200_000 }, queue: { timeout: 201 } }).queue.timeout,
    ).toBe(201)
  })

  it('reads every setting', () => {
    const settings = resolveSettings({
      driver: 'custom',
      disk: 'documents',
      fonts: [
        { family: 'Inter', src: 'resources/fonts/Inter.ttf' },
        {
          family: 'Inter Bold',
          src: 'resources/fonts/Inter-Bold.otf',
          fontWeight: 700,
          fontStyle: 'italic',
        },
      ],
      links: { schemes: ['https', 'https', 'mailto'] },
      limits: { maxPages: 10 },
      queue: { connection: 'redis', queue: 'pdfs', tries: 5, timeout: 300 },
    })
    expect(settings.driver).toBe('custom')
    expect(settings.disk).toBe('documents')
    expect(settings.fonts).toEqual([
      { family: 'Inter', src: 'resources/fonts/Inter.ttf', fontWeight: 400, fontStyle: 'normal' },
      {
        family: 'Inter Bold',
        src: 'resources/fonts/Inter-Bold.otf',
        fontWeight: 700,
        fontStyle: 'italic',
      },
    ])
    expect(settings.links.schemes).toEqual(['https', 'mailto'])
    expect(settings.limits.maxPages).toBe(10)
    expect(settings.queue).toEqual({ connection: 'redis', queue: 'pdfs', tries: 5, timeout: 300 })
    expect(resolveSettings({ links: {} }).links.schemes).toEqual(LINK_SCHEMES)
    expect(resolveSettings({ links: { schemes: [] } }).links.schemes).toEqual([])
  })

  it.each([
    ['(root)', 'nope'],
    ['(root)', []],
    ['unknown', { unknown: 1 }],
    ['driver', { driver: 'Bad Name' }],
    ['disk', { disk: 3 }],
    ['fonts', { fonts: 'x' }],
    [
      'fonts',
      { fonts: Array.from({ length: MAX_FONTS + 1 }, () => ({ family: 'A', src: 'a.ttf' })) },
    ],
    ['fonts[0]', { fonts: ['x'] }],
    ['fonts[0].colour', { fonts: [{ family: 'A', src: 'a.ttf', colour: 1 }] }],
    ['fonts[0].family', { fonts: [{ family: '', src: 'a.ttf' }] }],
    ['fonts[0].family', { fonts: [{ family: 'a"b', src: 'a.ttf' }] }],
    ['fonts[0].fontWeight', { fonts: [{ family: 'A', src: 'a.ttf', fontWeight: 950 }] }],
    ['fonts[0].fontWeight', { fonts: [{ family: 'A', src: 'a.ttf', fontWeight: 'bold' }] }],
    ['fonts[0].fontStyle', { fonts: [{ family: 'A', src: 'a.ttf', fontStyle: 'slanted' }] }],
    ['links', { links: [] }],
    ['links.extra', { links: { extra: 1 } }],
    ['links.schemes', { links: { schemes: ['javascript'] } }],
    ['links.schemes', { links: { schemes: 'https' } }],
    ['queue', { queue: 1 }],
    ['queue.retry', { queue: { retry: 1 } }],
    ['queue.connection', { queue: { connection: 'Bad!' } }],
    ['queue.tries', { queue: { tries: 0 } }],
    ['queue.timeout', { queue: { timeout: 3601 } }],
    ['queue.timeout', { queue: { timeout: 30 } }],
    ['queue.timeout', { limits: { timeoutMs: 200_000 }, queue: { timeout: 200 } }],
  ])('refuses a bad %s', (where, input) => {
    const error = refusal(() => resolveSettings(input))
    expect(error.code).toBe('pdf_invalid_config')
    expect(error.message).toContain(where)
  })

  it.each([
    '/etc/fonts/a.ttf',
    '../a.ttf',
    'fonts/../../a.ttf',
    'fonts/./a.ttf',
    'fonts//a.ttf',
    'C:/fonts/a.ttf',
    'https://evil.test/a.ttf',
    'fonts\\a.ttf',
    'fonts/a\u0000.ttf',
    'fonts/a.ttc',
    'fonts/a.ttf.exe',
    '',
    `${'a'.repeat(300)}.ttf`,
  ])('refuses the font path %j', (src) => {
    const error = refusal(() => resolveSettings({ fonts: [{ family: 'A', src }] }))
    expect(error.message).toContain('fonts[0].src')
  })

  it('refuses a non-string font path', () => {
    expect(refusal(() => resolveSettings({ fonts: [{ family: 'A', src: 1 }] })).code).toBe(
      'pdf_invalid_config',
    )
  })
})

describe('limits', () => {
  it('resolves, defaults and caps', () => {
    expect(resolveLimits(undefined)).toBe(DEFAULT_LIMITS)
    expect(resolveLimits({ maxPages: 7 }).maxPages).toBe(7)
    expect(resolveLimits({ maxPages: MAX_LIMITS.maxPages }).maxPages).toBe(MAX_LIMITS.maxPages)
    for (const value of [0, -1, 1.5, '3', MAX_LIMITS.maxPages + 1, Number.NaN])
      expect(refusal(() => resolveLimits({ maxPages: value })).message).toContain('limits.maxPages')
    expect(refusal(() => resolveLimits({ maxSheep: 1 })).message).toContain('limits.maxSheep')
    expect(refusal(() => resolveLimits([])).message).toContain('limits')
  })

  it('only narrows per render', () => {
    const base = resolveLimits({ maxPages: 10 })
    expect(narrowLimits(base, undefined)).toBe(base)
    expect(narrowLimits(base, { maxPages: 2 }).maxPages).toBe(2)
    expect(
      narrowLimits(base, { maxPages: undefined } as unknown as Partial<typeof base>).maxPages,
    ).toBe(10)
    expect(refusal(() => narrowLimits(base, { maxPages: 11 })).message).toContain('configured')
    expect(refusal(() => narrowLimits(base, { maxPages: 0 })).code).toBe('pdf_invalid_config')
    expect(
      refusal(() => narrowLimits(base, { nope: 1 } as unknown as Partial<typeof base>)).message,
    ).toContain('limits.nope')
    expect(refusal(() => narrowLimits(base, 'x' as unknown as Partial<typeof base>)).code).toBe(
      'pdf_invalid_config',
    )
  })
})
