/**
 * Template expansion: components, memo, forwardRef, fragments and arrays become primitives;
 * unsupported React features are refused with a hint; budgets hold; every content check reports
 * all its issues at once.
 */
import {
  Component,
  createContext,
  Fragment,
  forwardRef,
  createElement as h,
  lazy,
  memo,
  type ReactElement,
  type ReactNode,
  useState,
} from 'react'
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { DEFAULT_LIMITS, type PdfLimits } from '../src/limits.ts'
import { Document, Image, Link, Page, Svg, Text, View } from '../src/primitives.ts'
import { LINK_SCHEMES } from '../src/settings.ts'
import { expandDocument, MAX_DEPTH } from '../src/template/expand.ts'
import { dataUri, jpegHeader, onePage, png } from './helpers/fixtures.ts'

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

/** The element tree as plain data: [type, props-without-children, ...children]. */
function shape(node: ReactElement | string): unknown {
  if (typeof node === 'string') return node
  const { children, ...props } = node.props as { children?: unknown }
  const list = children === undefined ? [] : Array.isArray(children) ? children : [children]
  return [node.type, props, ...list.map((child) => shape(child as ReactElement | string))]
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
    const { element, stats } = expand(h(Invoice, { lines: ['a', 'b'] }))
    expect(shape(element)).toEqual([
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
    const { element } = expand(onePage(h(View, null, 'stray', 5n, h(Text, null, 'kept'))))
    expect(shape(element)).toEqual([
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
      'a function',
    ],
    [
      'a promise as a child',
      () => onePage(h(View, null, Promise.resolve(1) as unknown as ReactNode)),
      'a promise',
    ],
    [
      'a plain object as a child',
      () => onePage(h(View, null, { a: 1 } as unknown as ReactNode)),
      'an object',
    ],
    [
      'a symbol as a child',
      () => onePage(h(View, null, Symbol('s') as unknown as ReactNode)),
      'a symbol',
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
  it('turns byte and data: images into checked Buffers', () => {
    const bytes = png(2, 2)
    const { element, stats } = expand(
      onePage(
        h(Image, { src: bytes }),
        h(Image, { source: dataUri(bytes) }),
        h(Image, { src: jpegHeader(4, 4) }),
      ),
    )
    const page = (element.props as { children: ReactElement }).children
    const images = (page.props as { children: ReactElement[] }).children
    for (const image of images) {
      const props = image.props as { src: unknown; source?: unknown }
      expect(Buffer.isBuffer(props.src)).toBe(true)
      expect(props.source).toBeUndefined()
    }
    expect(stats.imageBytes).toBe(bytes.length * 2 + jpegHeader(4, 4).length)
  })

  it('copies image bytes, so later changes by the app do not reach the render', () => {
    const bytes = png(2, 2)
    const { element } = expand(onePage(h(Image, { src: bytes })))
    bytes.fill(0)
    const page = (element.props as { children: ReactElement }).children
    const image = (page.props as { children: ReactElement }).children
    expect((image.props as { src: Buffer }).src[0]).toBe(0x89)
  })

  it('reports every refused part at once, with paths', () => {
    const Logo = () => h(Image, { src: 'https://evil.example/logo.png' })
    const error = failure(
      onePage(
        h(Logo),
        h(Image, { src: { uri: 'http://169.254.169.254/' } }),
        h(Image, { src: '/etc/passwd' }),
        h(Image, { src: 'file:///etc/passwd' }),
        h(Image, { src: () => 'x' }),
        h('IMAGE', {}),
        h(Image, { src: Buffer.from('GIF89a') }),
        h(Image, { src: 'data:image/png;base64,AAAA' }),
        h(Link, { src: SCRIPT_URL }, 'x'),
        h('TEXT', { href: SCRIPT_URL }, 'y'),
        h('VIEW', { srcSet: 'https://evil.example/a.png 1x' }),
        h('VIEW', { layout: () => null }),
        h('CANVAS', { paint: () => null }),
        h(Svg, null, h('IMAGE', { href: 'https://evil.example/x' })),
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
      'remote_image',
      'unsupported_element',
      'unsupported_element',
      'image_missing',
    ])
    expect(error.issues[0]?.path).toEqual(['DOCUMENT', 'PAGE', 'Logo', 'IMAGE'])
    expect(error.issues[8]?.message).toContain('https, http, mailto, tel')
  })

  it('enforces image sizes, pixels and the total', () => {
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
    const total = failure(onePage(h(Image, { src: bytes }), h(Image, { src: bytes })), {
      maxTotalImageBytes: bytes.length + 1,
    })
    expect(total.issues.map((i) => i.code)).toEqual(['images_too_large'])
  })

  it('refuses huge pages', () => {
    for (const size of [
      [20_000, 100],
      { width: 100, height: 20_000 },
      [Number.POSITIVE_INFINITY, 1],
    ])
      expect(failure(h(Document, null, h('PAGE', { size }))).issues[0]?.code).toBe('page_too_large')
    expect(() => expand(h(Document, null, h(Page, { size: [600, 800] })))).not.toThrow()
    expect(() => expand(h(Document, null, h(Page, { size: 'LETTER' })))).not.toThrow()
  })

  it('allows safe links and anchors, removes key and ref', () => {
    const { element } = expand(
      onePage(
        h(Link, { src: 'https://example.com', key: 'k' }, 'site'),
        h(Link, { src: '#top' }, 'top'),
      ),
    )
    const page = (element.props as { children: ReactElement }).children
    const [first] = (page.props as { children: ReactElement[] }).children
    const props = first?.props as { readonly src?: string } | undefined
    expect(props?.src).toBe('https://example.com')
    expect(first?.key).toBeNull()
  })
})

describe('render props', () => {
  it('wraps render props: their output is expanded and checked', () => {
    const { element } = expand(
      onePage(
        h(Text, { render: ({ pageNumber }: { pageNumber: number }) => `Page ${pageNumber}` }),
      ),
    )
    const page = (element.props as { children: ReactElement }).children
    const text = (page.props as { children: ReactElement }).children
    const render = (text.props as { render: (args: unknown) => unknown }).render
    expect(render({ pageNumber: 2 })).toEqual(['Page 2'])

    const viewRender = expandRender(
      h(View, { render: () => h(Image, { src: 'https://evil.example/x.png' }) }),
    )
    expect(() => viewRender({})).toThrow(PdfError)
    try {
      viewRender({})
    } catch (error) {
      expect((error as PdfError).code).toBe('pdf_content_refused')
    }

    const throwing = expandRender(
      h(View, {
        render: () => {
          throw new Error('secret')
        },
      }),
    )
    expect(() => throwing({})).toThrow('A render prop of VIEW threw while rendering.')
    const pdfThrow = expandRender(
      h(View, {
        render: () => {
          throw new PdfError('pdf_timeout')
        },
      }),
    )
    expect(() => pdfThrow({})).toThrow(PdfError)
    const big = expandRender(
      h(View, { render: () => Array.from({ length: 3000 }, (_, i) => h(View, { key: i })) }),
    )
    expect(() => big({})).toThrow('limits.maxNodes')
  })
})

function expandRender(node: ReactElement): (args: unknown) => unknown {
  const { element } = expand(onePage(node))
  const page = (element.props as { children: ReactElement }).children
  const inner = (page.props as { children: ReactElement }).children
  return (inner.props as { render: (args: unknown) => unknown }).render
}
