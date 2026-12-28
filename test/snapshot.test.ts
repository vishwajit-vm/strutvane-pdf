/**
 * Props are copied as plain data before they are checked: proxies and getters are read once,
 * what can't be copied becomes a value no check accepts, and the copy is clonable for the worker.
 */
import { createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import type { PdfError } from '../src/errors.ts'
import { DEFAULT_LIMITS } from '../src/limits.ts'
import { Document, Image, Page, Text, View } from '../src/primitives.ts'
import { expandDocument, type PdfNode } from '../src/template/expand.ts'
import { isStyle } from '../src/template/props.ts'
import { snapshot, UNCOPYABLE } from '../src/template/snapshot.ts'
import { makeService, png } from './helpers/fixtures.ts'

describe('snapshot', () => {
  it('copies plain data deeply, keeping functions and bytes as they are', () => {
    const fn = () => 1
    const bytes = new Uint8Array([1])
    const date = new Date('2026-12-28T00:00:00Z')
    const value = { a: [1, 'x', { b: true, n: null }], fn, bytes, date, nil: Object.create(null) }
    const copy = snapshot(value) as typeof value
    expect(copy).toEqual(value)
    expect(copy).not.toBe(value)
    expect(copy.a).not.toBe(value.a)
    expect(copy.fn).toBe(fn)
    expect(copy.bytes).toBe(bytes)
    expect(copy.date).not.toBe(date)
    expect(copy.date.getTime()).toBe(date.getTime())
    const proto = snapshot(JSON.parse('{"__proto__": {"polluted": 1}}')) as Record<string, unknown>
    expect(Object.hasOwn(proto, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  it('turns what it cannot copy into UNCOPYABLE', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    let deep: unknown = 1
    for (let i = 0; i < 10; i += 1) deep = { deep }
    const throwing = {
      get x(): never {
        throw new Error('trap')
      },
    }
    expect(snapshot(new Map())).toBe(UNCOPYABLE)
    expect(snapshot(new Date(Number.NaN))).toBe(UNCOPYABLE)
    expect(snapshot(Array.from({ length: 1001 }))).toBe(UNCOPYABLE)
    expect(snapshot(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`k${i}`, i])))).toBe(
      UNCOPYABLE,
    )
    expect(JSON.stringify(snapshot(cyclic))).toContain('{}')
    expect(JSON.stringify(snapshot(deep))).not.toContain('1')
    expect(snapshot(throwing)).toBe(UNCOPYABLE)
    expect(snapshot(new Proxy(new Date(), {}))).toBe(UNCOPYABLE)
    expect(snapshot(new Proxy(new Uint8Array(4), {}))).toBe(UNCOPYABLE)
  })
})

describe('props are checked as copied', () => {
  const first = (tree: PdfNode) => {
    const page = tree.children[0]
    if (page === undefined || typeof page === 'string') throw new Error('no page')
    return page.children[0] as PdfNode
  }

  it('reads a getter once: the checked value is the rendered one', () => {
    let reads = 0
    const style = {
      get color() {
        reads += 1
        return reads === 1 ? 'red' : 'red /AA << >>'
      },
    }
    const { tree } = expandDocument(h(Document, null, h(Page, null, h(View, { style }))), {
      limits: DEFAULT_LIMITS,
      schemes: [],
    })
    expect(reads).toBe(1)
    expect(first(tree).props['style']).toEqual({ color: 'red' })
    expect(structuredClone(tree)).toEqual(tree)
  })

  it('reports values it could not copy instead of dropping them', () => {
    const throwing = {
      get color(): never {
        throw new Error('trap')
      },
    }
    let caught: unknown
    try {
      expandDocument(
        h(
          Document,
          null,
          h(
            Page,
            null,
            h(View, { style: new Map([['color', 'red']]) as never }),
            h(View, { bookmark: new Map() as never } as never),
            h(View, { style: throwing }),
            h(View, { style: { '@media print': new Map() } as never }),
            h(Image, { src: new Proxy(png(1, 1), {}) }),
          ),
        ),
        { limits: DEFAULT_LIMITS, schemes: [] },
      )
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ code: 'pdf_content_refused' })
    expect((caught as PdfError).issues.map((item) => item.code)).toEqual([
      'invalid_prop',
      'invalid_prop',
      'invalid_prop',
      'invalid_prop',
      'image_format',
    ])
    expect(isStyle(UNCOPYABLE)).toBe(false)
  })

  it('renders props held in proxies (reactive state) and keeps the pool clean', async () => {
    const { service } = makeService()
    const style = new Proxy({ fontSize: 12, color: 'black' }, {})
    for (let i = 0; i < 3; i += 1)
      await expect(
        service.render(() => h(Document, null, h(Page, null, h(Text, { style }, 'x'))), {}),
      ).resolves.toMatchObject({ pages: 1 })
  })
})
