/**
 * Template expansion: components, memo, forwardRef, fragments and arrays become primitives;
 * unsupported React features are refused with a hint; budgets hold; every content check reports
 * all its issues at once.
 */

import { deflateSync } from 'node:zlib'
import {
  Component,
  createContext,
  Fragment,
  forwardRef,
  createElement as h,
  lazy,
  memo,
  type ReactNode,
  useState,
} from 'react'
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { DEFAULT_LIMITS, type PdfLimits } from '../src/limits.ts'
import { PageNumber } from '../src/page-number.ts'
import { Document, Image, Link, Page, Svg, Text, View } from '../src/primitives.ts'
import { LINK_SCHEMES } from '../src/settings.ts'
import { expandDocument, MAX_DEPTH, type PdfNode } from '../src/template/expand.ts'
import {
  chunk,
  dataUri,
  ihdr,
  jpegHeader,
  onePage,
  PNG_SIGNATURE,
  png,
} from './helpers/fixtures.ts'

/** A script URL, kept in one place: every use is a refusal test. */
const SCRIPT_URL = ['javascript', 'alert(1)'].join(':')

const options = (limits: Partial<PdfLimits> = {}) => ({
  limits: { ...DEFAULT_LIMITS, ...limits },
  schemes: LINK_SCHEMES,
})

function expand(node: ReactNode, limits: Partial<PdfLimits> = {}) {
  return expandDocument(node, options(limits))
}

function failure(node: ReactNode, limits: Partial<PdfLimits> = {}): PdfError {
  try {
    expand(node, limits)
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

/** The node tree as nested arrays: [type, props, ...children]. */
function shape(node: PdfNode | string): unknown {
  if (typeof node === 'string') return node
  return [node.type, node.props, ...node.children.map(shape)]
}

/** The first page's children. */
function pageChildren(tree: PdfNode): readonly (PdfNode | string)[] {
  const page = tree.children[0]
  if (page === undefined || typeof page === 'string') throw new Error('no page')
  return page.children
}

describe('expansion', () => {
  it('calls components, unwraps memo and forwardRef, flattens fragments and arrays', () => {
    const Title = ({ text }: { text: string }) => h(Text, null, text)
    const Memo = memo(({ n }: { n: number }) => h(Text, null, 'n=', n))
    const Ref = forwardRef<unknown, { label: string }>(({ label }, _ref) => h(Text, null, label))
    Ref.displayName = 'RefLabel'
    const Invoice = ({ lines }: { lines: string[] }) =>
      h(
        Document,
        { title: 'Invoice' },
        h(
          Page,
          { size: 'A4' },
          h(Title, { text: 'Hello' }),
          h(Fragment, null, h(Memo, { n: 3 }), [h(Ref, { key: 'r', label: 'ref' })]),
          lines.map((line) => h(View, { key: line }, h(Text, null, line))),
          null,
          false,
          undefined,
        ),
      )
    const { tree, stats } = expand(h(Invoice, { lines: ['a', 'b'] }))
    expect(shape(tree)).toEqual([
      'DOCUMENT',
      { title: 'Invoice' },
      [
        'PAGE',
        { size: 'A4' },
        ['TEXT', {}, 'Hello'],
        ['TEXT', {}, 'n=', '3'],
        ['TEXT', {}, 'ref'],
        ['VIEW', {}, ['TEXT', {}, 'a']],
        ['VIEW', {}, ['TEXT', {}, 'b']],
      ],
    ])
    expect(stats.nodes).toBe(9)
    expect(stats.textLength).toBe('Hello'.length + 'n='.length + 1 + 'ref'.length + 2)
  })

  it('drops text outside Text, Link, Note and Tspan (react-pdf would warn on the console)', () => {
    const { tree } = expand(onePage(h(View, null, 'stray', 5n, h(Text, null, 'kept'))))
    expect(shape(tree)).toEqual([
      'DOCUMENT',
      {},
      ['PAGE', { size: 'A4' }, ['VIEW', {}, ['TEXT', {}, 'kept']]],
    ])
  })

  it('needs exactly one Document of Pages', () => {
    for (const node of [
      null,
      h(Page, null),
      [h(Document, { key: 1 }, h(Page, null)), h(Document, { key: 2 }, h(Page, null))],
      h(Document, null),
      h(Document, null, h(View, null)),
      'text',
    ])
      expect(failure(node).code).toBe('pdf_template_invalid')
  })

  it.each([
    ['an HTML tag', () => onePage(h('div', null, 'x')), 'not a PDF element'],
    [
      'a hook',
      () => {
        const Counter = () => {
          const [n] = useState(1)
          return h(Text, null, n)
        }
        return onePage(h(Counter))
      },
      'hooks are not available',
    ],
    [
      'an async component',
      () => {
        const Async = async () => h(Text, null, 'x')
        return onePage(h(Async as unknown as () => ReactNode))
      },
      'async components',
    ],
    [
      'a class component',
      () => {
        class Legacy extends Component {
          override render() {
            return h(Text, null, 'x')
          }
        }
        return onePage(h(Legacy))
      },
      'class components',
    ],
    [
      'a context provider',
      () => {
        const Ctx = createContext(1)
        return onePage(h(Ctx.Provider, { value: 2 }, h(Text, null, 'x')))
      },
      'context providers',
    ],
    [
      'a lazy component',
      () => onePage(h(lazy(async () => ({ default: () => h(Text, null, 'x') })))),
      'lazy',
    ],
    [
      'a function as a child',
      () => onePage(h(View, null, (() => 'x') as unknown as ReactNode)),
      '(got function)',
    ],
    [
      'a promise as a child',
      () => onePage(h(View, null, Promise.resolve(1) as unknown as ReactNode)),
      '(got promise)',
    ],
    [
      'a plain object as a child',
      () => onePage(h(View, null, { a: 1 } as unknown as ReactNode)),
      '(got object)',
    ],
    [
      'a symbol as a child',
      () => onePage(h(View, null, Symbol('s') as unknown as ReactNode)),
      '(got symbol)',
    ],
  ])('refuses %s with a hint', (_name, build, hint) => {
    const error = failure(build())
    expect(error.code).toBe('pdf_template_invalid')
    expect(error.message).toContain(hint)
  })

  it('turns a throwing component into pdf_template_failed without its message', () => {
    const secret = 'customer card 4111'
    const Boom = () => {
      throw new Error(secret)
    }
    const error = failure(onePage(h(Boom)))
    expect(error.code).toBe('pdf_template_failed')
    expect(error.message).toBe('The component Boom threw while rendering.')
    expect(error.message).not.toContain(secret)
    expect((error.cause as Error).message).toBe(secret)
    const Inner = () => {
      throw new PdfError('pdf_too_large')
    }
    expect(failure(onePage(h(Inner))).code).toBe('pdf_too_large')
    const Anonymous = [
      () => {
        throw 'x'
      },
    ][0] as () => ReactNode
    expect(failure(onePage(h(Anonymous))).message).toContain('Anonymous')
  })

  it('names components from their code only', () => {
    const Named = () => h('div')
    Object.defineProperty(Named, 'name', { value: 'A<b>"c\nd' })
    expect(failure(onePage(h(Named))).message).toContain('Abcd')
  })
})

describe('budgets', () => {
  it('counts elements', () => {
    const many = (n: number) => onePage(...Array.from({ length: n }, (_, i) => h(View, { key: i })))
    expect(() => expand(many(8), { maxNodes: 10 })).not.toThrow()
    const error = failure(many(9), { maxNodes: 10 })
    expect(error.code).toBe('pdf_too_large')
    expect(error.message).toContain('limits.maxNodes')
  })

  it('counts text', () => {
    expect(
      failure(onePage(h(Text, null, 'x'.repeat(11))), { maxTextLength: 10 }).message,
    ).toContain('limits.maxTextLength')
  })

  it('limits depth, through components too', () => {
    const Deep = ({ n }: { n: number }): ReactNode => (n === 0 ? null : h(Deep, { n: n - 1 }))
    const error = failure(onePage(h(Deep, { n: MAX_DEPTH + 10 })))
    expect(error.code).toBe('pdf_too_large')
    const Loop = (): ReactNode => h(Loop)
    expect(failure(onePage(h(Loop))).code).toBe('pdf_too_large')
  })
})

describe('content checks', () => {
  it('turns byte and data: images into checked byte copies, one per image', () => {
    const bytes = png(2, 2)
    const { tree, stats } = expand(
      onePage(
        h(Image, { src: bytes }),
        h(Image, { source: dataUri(bytes) }),
        h(Image, { src: jpegHeader(4, 4) }),
        h(Image, { src: bytes }),
      ),
    )
    const images = pageChildren(tree) as PdfNode[]
    for (const image of images) {
      expect(image.props['src']).toBeInstanceOf(Uint8Array)
      expect(image.props['source']).toBeUndefined()
    }
    expect(images[0]?.props['src']).toBe(images[3]?.props['src'])
    expect(stats.imageBytes).toBe(bytes.length * 2 + jpegHeader(4, 4).length)
    expect(stats.imagePixels).toBe(4 * 3 + 16)
  })

  it('copies image bytes, so later changes by the app do not reach the render', () => {
    const bytes = png(2, 2)
    const { tree } = expand(onePage(h(Image, { src: bytes })))
    bytes.fill(0)
    const image = pageChildren(tree)[0] as PdfNode
    expect((image.props['src'] as Uint8Array)[0]).toBe(0x89)
  })

  it('reports every refused part at once, with paths', () => {
    const Logo = () => h(Image, { src: 'https://evil.example/logo.png' })
    const error = failure(
      onePage(
        h(Logo),
        h('IMAGE', { src: { uri: 'http://169.254.169.254/' } }),
        h(Image, { src: '/etc/passwd' }),
        h(Image, { src: 'file:///etc/passwd' }),
        h('IMAGE', { src: () => 'x' }),
        h('IMAGE', {}),
        h(Image, { src: Buffer.from('GIF89a') }),
        h(Image, { src: 'data:image/png;base64,AAAA' }),
        h(Link, { src: SCRIPT_URL }, 'x'),
        h('TEXT', { href: SCRIPT_URL }, 'y'),
        h('VIEW', { srcSet: 'https://evil.example/a.png 1x' }),
        h('VIEW', { layout: () => null }),
        h('CANVAS', { paint: () => null }),
        h(Svg, null, h('RECT', { xlinkHref: '#logo' })),
      ),
    )
    expect(error.code).toBe('pdf_content_refused')
    expect(error.issues.map((i) => i.code)).toEqual([
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      'image_missing',
      'image_format',
      'image_format',
      'unsafe_link',
      'unsafe_link',
      'unsupported_prop',
      'unsupported_prop',
      'unsupported_element',
      'unsupported_prop',
    ])
    expect(error.issues[0]?.path).toEqual(['DOCUMENT', 'PAGE', 'Logo', 'IMAGE'])
    expect(error.issues[8]?.message).toContain('https, http, mailto, tel')
    expect(error.issues[10]?.message).toBe('The prop srcSet is not supported on this element.')
    expect(error.issues[13]?.message).toBe('The prop xlinkHref is not supported on this element.')
  })

  it('enforces image sizes, pixels per image and in total, and bytes in total', () => {
    const bytes = png(10, 10)
    expect(failure(onePage(h(Image, { src: bytes })), { maxImageBytes: 10 }).issues[0]?.code).toBe(
      'image_too_large',
    )
    expect(
      failure(onePage(h(Image, { src: dataUri(bytes) })), { maxImageBytes: 10 }).issues[0]?.code,
    ).toBe('image_too_large')
    expect(failure(onePage(h(Image, { src: bytes })), { maxImagePixels: 99 }).issues[0]?.code).toBe(
      'image_too_many_pixels',
    )
    const total = failure(onePage(h(Image, { src: bytes }), h(Image, { src: png(10, 10) })), {
      maxTotalImageBytes: bytes.length + 1,
    })
    expect(total.issues.map((i) => i.code)).toEqual(['images_too_large'])
    const reused = failure(
      onePage(...Array.from({ length: 5 }, (_, i) => h(Image, { key: i, src: bytes }))),
      { maxTotalImagePixels: 450 },
    )
    expect(reused.issues.map((i) => i.code)).toEqual(['images_too_many_pixels'])
  })

  it('budgets decoded image bytes over every use (outside the worker heap cap)', () => {
    // 1000 × 1000 16-bit RGBA: 8 MB decoded, a few kilobytes on file.
    const big = Buffer.concat([
      PNG_SIGNATURE,
      chunk('IHDR', ihdr(1000, 1000, { depth: 16, colourType: 6 })),
      chunk('IDAT', deflateSync(Buffer.alloc(1000 * (1 + 8000)))),
      chunk('IEND', new Uint8Array()),
    ])
    expect(big.length).toBeLessThan(100_000)
    const one = expand(onePage(h(Image, { src: big })), { maxTotalImageDecodedBytes: 10_000_000 })
    expect(one.stats.imageDecodedBytes).toBe(1000 * 8001)
    const error = failure(onePage(h(Image, { src: big }), h(Image, { src: big })), {
      maxTotalImageDecodedBytes: 10_000_000,
    })
    expect(error.issues.map((i) => i.code)).toEqual(['images_too_much_decoded'])
  })

  it('checks page sizes', () => {
    for (const size of [
      [20_000, 100],
      { width: 100, height: 20_000 },
      [Number.POSITIVE_INFINITY, 100],
      [10, 10],
      [-100, 100],
      ['1000in', 100],
      { width: '10in', height: 100 },
      { width: 100, height: 100, extra: 1 },
      '1000in',
      5,
      [100],
    ])
      expect(failure(h(Document, null, h('PAGE', { size }))).issues[0]?.code).toBe('page_size')
    for (const size of ['A4', 'LETTER', '4A0', 'RA2', 600, [600, 800], { width: 600, height: 800 }])
      expect(() => expand(h(Document, null, h('PAGE', { size })))).not.toThrow()
  })

  it('allows safe links and anchors, removes key and ref', () => {
    const { tree } = expand(
      onePage(
        h(Link, { src: 'https://example.com', key: 'k' }, 'site'),
        h(Link, { src: '#top' }, 'top'),
      ),
    )
    const [first] = pageChildren(tree) as PdfNode[]
    expect(first?.props).toEqual({ src: 'https://example.com' })
  })

  it('refuses props whose values could write into the file', () => {
    const error = failure(
      h(
        'DOCUMENT',
        {
          pageMode: 'UseNone /OpenAction << /S /JavaScript >>',
          pageLayout: 'x',
          language: 'en US',
        },
        h(
          'PAGE',
          { orientation: 'sideways', dpi: 300 },
          h('TEXT', { id: 'a b', bookmark: { title: 'x', action: 'y' } }, 'x'),
          h('TEXT_INPUT', { format: { type: 'number', currency: '"); app.alert(1); //' } }),
          h('CHECKBOX', { onState: 'Yes /AA << >>' }),
          h('VIEW', { style: { color: 'red /AA' } }),
          h('VIEW', { style: { color: () => 'red' } }),
          h('VIEW', { style: [[{ color: 'red' }]] }),
          h(Svg, null, h('PATH', { d: 'M0 0 /JS' })),
        ),
      ),
    )
    expect(error.issues.map((i) => [i.code, i.params?.['name']])).toEqual([
      ['invalid_prop', 'pageMode'],
      ['invalid_prop', 'pageLayout'],
      ['invalid_prop', 'language'],
      ['invalid_prop', 'orientation'],
      ['unsupported_prop', 'dpi'],
      ['invalid_prop', 'id'],
      ['invalid_prop', 'bookmark'],
      ['unsupported_element', 'TextInput'],
      ['unsupported_element', 'Checkbox'],
      ['invalid_prop', 'style'],
      ['invalid_prop', 'style'],
      ['invalid_prop', 'style'],
      ['invalid_prop', 'd'],
    ])
  })

  it('accepts the props a real invoice uses', () => {
    const created = new Date('2026-12-28T00:00:00Z')
    expect(() =>
      expand(
        h(
          Document,
          {
            title: 'Invoice',
            author: 'Shop',
            language: 'en-GB',
            pageMode: 'useOutlines',
            pageLayout: 'oneColumn',
            pdfVersion: '1.7',
            creationDate: created,
          },
          h(
            Page,
            {
              size: 'A4',
              orientation: 'portrait',
              style: { padding: 40, fontFamily: 'Helvetica' },
              wrap: true,
            },
            h(View, {
              id: 'top',
              fixed: true,
              style: [{ flexDirection: 'row' }, { gap: 4 }],
              bookmark: { title: 'Top', expanded: true },
            } as never),
            h(
              Text,
              {
                orphans: 2,
                widows: 2,
                style: { '@media max-width: 400': { fontSize: 8 } } as never,
              },
              'Total',
            ),
            h(PageNumber, { format: 'Page {pageNumber} of {totalPages}' }),
            h('NOTE', { fixed: true }, 'note'),
            h(
              Svg,
              { width: 100, height: 50, viewBox: '0 0 100 50' },
              h(
                'LINEAR_GRADIENT',
                { id: 'g', x1: 0, x2: 1 },
                h('STOP', { offset: '0%', stopColor: '#fff' }),
              ),
              h('RECT', {
                x: 0,
                y: 0,
                width: 100,
                height: 50,
                fill: 'url(#g)',
                transform: 'rotate(45 50 25)',
              }),
              h('IMAGE', { src: png(2, 2), x: 1, y: 1, width: 10, height: 10 }),
              h('TEXT', { x: 5, y: 20, fontSize: 10 }, h('TSPAN', { fill: 'red' }, 'svg text')),
            ),
          ),
        ),
      ),
    ).not.toThrow()
  })

  it('checks page number formats', () => {
    expect(() =>
      expand(onePage(h(PageNumber, { format: '{pageNumber}/{totalPages}' }))),
    ).not.toThrow()
    expect(failure(onePage(h(PageNumber, { format: '{process.env}' }))).issues[0]?.code).toBe(
      'invalid_prop',
    )
    expect(failure(onePage(h(PageNumber, { format: 'x'.repeat(201) }))).issues[0]?.code).toBe(
      'invalid_prop',
    )
  })

  it('refuses callbacks: render, layout and hyphenation run outside the checks', () => {
    const error = failure(
      onePage(
        h('TEXT', { render: () => 'x' }),
        h('VIEW', { render: () => null }),
        h('TEXT', { hyphenationCallback: (w: string) => [w] }, 'x'),
      ),
    )
    expect(error.issues.map((i) => i.params?.['name'])).toEqual([
      'render',
      'render',
      'hyphenationCallback',
    ])
  })

  it('cleans prop names taken from data', () => {
    const error = failure(onePage(h('VIEW', { 'a"><b': 1, '': 2 })))
    expect(error.issues.map((i) => i.params?.['name'])).toEqual(['ab', '(unnamed)'])
  })

  it('refuses unknown props on text outside an Svg', () => {
    expect(failure(onePage(h('TSPAN', { fill: 'red' }))).issues[0]?.code).toBe('unsupported_prop')
  })
})
