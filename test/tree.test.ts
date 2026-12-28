/**
 * The in-thread renderer's failure paths, with react-pdf replaced by a stand-in: no page count
 * (fail closed), pages and bytes over the limits while streaming, a failing layout, a failing
 * stream, an abort while streaming; and the renderer version check.
 */
import { Readable } from 'node:stream'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LIMITS } from '../src/limits.ts'
import { png, zlibBomb } from './helpers/fixtures.ts'

interface Behaviour {
  pages: number | undefined
  chunks: (string | Uint8Array)[]
  layoutError?: Error
  streamError?: Error
  element?: ReactElement
}

const behaviour: Behaviour = { pages: 1, chunks: [] }
const destroyed: boolean[] = []

vi.mock('@react-pdf/renderer', async (original) => {
  const actual = await original<typeof import('@react-pdf/renderer')>()
  return {
    ...actual,
    pdf: (element: ReactElement<{ onRender?: (report: unknown) => void }>) => ({
      async toBuffer() {
        behaviour.element = element
        if (behaviour.layoutError !== undefined) throw behaviour.layoutError
        if (behaviour.pages !== undefined)
          element.props.onRender?.({
            _INTERNAL__LAYOUT__DATA_: { children: Array.from({ length: behaviour.pages }) },
          })
        else element.props.onRender?.({})
        const stream = Readable.from(
          (async function* () {
            for (const chunk of behaviour.chunks) yield chunk
            if (behaviour.streamError !== undefined) throw behaviour.streamError
          })(),
        )
        const destroy = stream.destroy.bind(stream)
        stream.destroy = (error?: Error) => {
          destroyed.push(true)
          return destroy(error)
        }
        return stream
      },
    }),
  }
})

const { renderTree } = await import('../src/render/tree.ts')
const { assertRendererVersions, installedVersions, RENDERER_VERSIONS } = await import(
  '../src/render/versions.ts'
)
const document = {
  type: 'DOCUMENT',
  props: {},
  children: [{ type: 'PAGE', props: {}, children: [] }],
}

function run(limits = DEFAULT_LIMITS, signal = new AbortController().signal) {
  return renderTree(document, { limits, fonts: [], signal })
}

afterEach(() => {
  behaviour.pages = 1
  behaviour.chunks = []
  delete behaviour.layoutError
  delete behaviour.streamError
  destroyed.length = 0
})

describe('reactPdfDriver', () => {
  it('collects string and byte chunks', async () => {
    behaviour.chunks = ['%PDF-', new TextEncoder().encode('1.7')]
    const result = await run()
    expect(new TextDecoder().decode(result.bytes)).toBe('%PDF-1.7')
    expect(result.pages).toBe(1)
  })

  it('fails closed without a page count', async () => {
    behaviour.pages = undefined
    await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
    expect(destroyed).toEqual([true])
  })

  it('stops at maxPages before reading the output', async () => {
    behaviour.pages = 3
    await expect(run({ ...DEFAULT_LIMITS, maxPages: 2 })).rejects.toMatchObject({
      code: 'pdf_too_large',
    })
    expect(destroyed).toEqual([true])
  })

  it('stops reading at maxBytes', async () => {
    behaviour.chunks = [new Uint8Array(60), new Uint8Array(60)]
    await expect(run({ ...DEFAULT_LIMITS, maxBytes: 100 })).rejects.toMatchObject({
      code: 'pdf_too_large',
    })
  })

  it('wraps layout and stream failures, keeping the cause', async () => {
    behaviour.layoutError = new Error('yoga')
    await expect(run()).rejects.toMatchObject({
      code: 'pdf_render_failed',
      cause: behaviour.layoutError,
    })
    delete behaviour.layoutError
    behaviour.chunks = ['%PDF-']
    behaviour.streamError = new Error('pdfkit')
    await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
  })

  it('stops on abort', async () => {
    await expect(run(DEFAULT_LIMITS, AbortSignal.abort(new Error('before')))).rejects.toThrow(
      'before',
    )
    const controller = new AbortController()
    behaviour.chunks = ['%PDF-', '1.7']
    const reason = new Error('during')
    const work = run(DEFAULT_LIMITS, controller.signal)
    controller.abort(reason)
    await expect(work).rejects.toThrow('during')
  })
})

describe('turning the tree back into elements', () => {
  it('passes image bytes as Buffers, page-number formats as callbacks, and reports the layout', async () => {
    behaviour.chunks = ['%PDF-']
    const bytes = new Uint8Array([1, 2, 3, 4]).subarray(1, 3)
    await renderTree(
      {
        type: 'DOCUMENT',
        props: { title: 'T' },
        children: [
          {
            type: 'PAGE',
            props: {},
            children: [
              { type: 'IMAGE', props: { src: bytes }, children: [] },
              {
                type: 'TEXT',
                props: { pageNumberFormat: '{pageNumber}/{totalPages}' },
                children: [],
              },
              { type: 'TEXT', props: {}, children: ['plain'] },
            ],
          },
        ],
      },
      { limits: DEFAULT_LIMITS, fonts: [] },
    )
    const root = behaviour.element as ReactElement<Record<string, unknown>>
    expect(root.props['title']).toBe('T')
    expect(typeof root.props['onRender']).toBe('function')
    const page = root.props['children'] as ReactElement<{
      children: ReactElement<Record<string, unknown>>[]
    }>
    const [image, number, plain] = page.props.children.map((child) => child.props)
    expect(Buffer.isBuffer(image?.['src'])).toBe(true)
    expect(Buffer.from(image?.['src'] as Buffer).toJSON().data).toEqual([2, 3])
    expect(number?.['pageNumberFormat']).toBeUndefined()
    const render = number?.['render'] as (page: object) => string
    expect(render({ pageNumber: 1, totalPages: 2 })).toBe('1/2')
    expect(plain?.['children']).toBe('plain')
  })
})

describe('image data', () => {
  it('refuses a PNG whose data inflates past its header, before layout', async () => {
    behaviour.chunks = ['%PDF-']
    delete behaviour.element
    const image = (src: Uint8Array) => ({ type: 'IMAGE', props: { src }, children: [] })
    const tree = (src: Uint8Array) => ({
      type: 'DOCUMENT',
      props: {},
      children: [{ type: 'PAGE', props: {}, children: [image(src), image(src)] }],
    })
    await expect(
      renderTree(tree(zlibBomb(4 * 1024 * 1024)), { limits: DEFAULT_LIMITS, fonts: [] }),
    ).rejects.toMatchObject({ code: 'pdf_content_refused' })
    expect(behaviour.element).toBeUndefined()
    await expect(
      renderTree(tree(png(4, 4)), { limits: DEFAULT_LIMITS, fonts: [] }),
    ).resolves.toMatchObject({ pages: 1 })
  })
})

describe('renderer versions', () => {
  it('finds the installed versions as react-pdf loads them, and they are the expected ones', () => {
    const installed = installedVersions()
    expect(installed).toEqual(RENDERER_VERSIONS)
    expect(() => assertRendererVersions(installed)).not.toThrow()
  })

  it('fails closed on any other version, naming the package', () => {
    for (const name of Object.keys(RENDERER_VERSIONS)) {
      let error: unknown
      try {
        assertRendererVersions({ ...RENDERER_VERSIONS, [name]: '99.0.0' })
      } catch (caught) {
        error = caught
      }
      expect(error).toMatchObject({ code: 'pdf_render_failed' })
      expect((error as Error).message).toContain(`${name} 99.0.0`)
    }
    const missing: Record<string, string> = { ...RENDERER_VERSIONS }
    delete missing['pdfkit']
    expect(() => assertRendererVersions(missing)).toThrow('pdfkit undefined')
  })

  it('reports a missing renderer package', () => {
    expect(() => installedVersions('file:///nowhere/at/all/x.js')).toThrow()
  })
})
