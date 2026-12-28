/**
 * Attack-style tests (RFC-0032 §11): a render never fetches or reads anything (SSRF, local
 * files), links can't run script, text can't become markup, a hostile template can't print its
 * data to the console, and react-pdf's global font store can't be used to fetch.
 *
 * Every test counts requests on a real local HTTP server and calls to `fetch`; both must stay 0.
 */
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Font } from '@react-pdf/renderer'
import { createElement as h, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { DEFAULT_LIMITS } from '../src/limits.ts'
import { PageNumber } from '../src/page-number.ts'
import { Document, Image, ImageBackground, Link, Page, Svg, Text, View } from '../src/primitives.ts'
import { assertNoFetchingFonts } from '../src/render/font-store.ts'
import { renderTree } from '../src/render/tree.ts'
import { expandDocument } from '../src/template/expand.ts'
import {
  makeService,
  onePage,
  pdfSyntax,
  pdfText,
  png,
  tempDir,
  twoHeaders,
  zlibBomb,
} from './helpers/fixtures.ts'

let server: Server
let base = ''
let requests = 0
let fetchSpy: { mock: { calls: unknown[][] }; mockRestore: () => void }
const consoleSpies: { mockRestore: () => void }[] = []

beforeAll(async () => {
  server = createServer((_request, response) => {
    requests += 1
    response.writeHead(200, { 'content-type': 'image/png' })
    response.end(Buffer.from(png(2, 2)))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.close()
  await once(server, 'close')
})

beforeEach(() => {
  requests = 0
  fetchSpy = vi.spyOn(globalThis, 'fetch')
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const)
    consoleSpies.push(vi.spyOn(console, method).mockImplementation(() => undefined))
})

afterEach(() => {
  expect(requests).toBe(0)
  // yoga-layout loads its embedded WebAssembly through fetch() of a data: URL; nothing else may
  // reach fetch.
  const fetched = fetchSpy.mock.calls.map((call) => String(call[0]))
  expect(fetched.filter((url) => !url.startsWith('data:application/octet-stream;base64,'))).toEqual(
    [],
  )
  for (const spy of consoleSpies.splice(0)) {
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  }
  fetchSpy.mockRestore()
})

async function refusedCodes(template: () => ReactNode): Promise<string[]> {
  const { service } = makeService()
  try {
    await service.render(template, {})
  } catch (error) {
    if (error instanceof PdfError && error.code === 'pdf_content_refused')
      return error.issues.map((item) => item.code)
    throw error
  }
  throw new Error('expected pdf_content_refused')
}

describe('no fetching, no file reads', () => {
  it('refuses every way to name a remote or local image', async () => {
    const file = join(tempDir(), 'secret.png')
    writeFileSync(file, png(2, 2))
    const codes = await refusedCodes(() =>
      onePage(
        h(Image, { src: `${base}/a.png` }),
        h(Image, { src: { uri: `${base}/b.png`, method: 'POST', headers: {}, body: '' } }),
        h(Image, { source: `${base}/c.png` }),
        h('IMAGE', { src: { url: `${base}/d.png` } }),
        h(Image, { src: () => `${base}/e.png` }),
        h(Image, { src: async () => png(2, 2) }),
        h(Image, { src: Promise.resolve(png(2, 2)) }),
        h(Image, { src: file }),
        h(Image, { src: `file://${file}` }),
        h(Image, { src: { data: Buffer.from(png(2, 2)), format: 'png' } }),
        h(ImageBackground, { src: `${base}/f.png` }),
        h('IMAGE', { src: png(2, 2), srcSet: `${base}/g.png 1x` }),
        h(Svg, null, h(Image, { src: `${base}/h.png` })),
        h(Image, { src: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}` }),
      ),
    )
    expect(codes).toEqual([
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      // A promise can't be copied as data: refused as not an image at all.
      'image_format',
      'remote_image',
      'remote_image',
      'remote_image',
      'remote_image',
      'unsupported_prop',
      'remote_image',
      'image_format',
    ])
  })

  it('refuses SVG references that would merge a link target into an image (xlinkHref)', async () => {
    const codes = await refusedCodes(() =>
      onePage(
        h(
          Svg,
          null,
          h('IMAGE', { id: 'logo', src: png(2, 2) }),
          h('RECT', { xlinkHref: '#logo', src: `${base}/latest/meta-data/` }),
          h('USE', { href: '#logo' }),
        ),
      ),
    ).catch((error: unknown) => {
      // <USE> is not a react-pdf primitive at all.
      if (error instanceof PdfError) return [error.code]
      throw error
    })
    expect(codes).toEqual(['pdf_template_invalid'])
    const refused = await refusedCodes(() =>
      onePage(
        h(
          Svg,
          null,
          h('IMAGE', { id: 'logo', src: png(2, 2) }),
          h('RECT', { xlinkHref: '#logo', src: `${base}/latest/meta-data/` }),
        ),
      ),
    )
    expect(refused).toEqual(['unsupported_prop', 'unsupported_prop'])
  })

  it('refuses callbacks that would run at layout time', async () => {
    const codes = await refusedCodes(() =>
      onePage(h('VIEW', { render: () => h(Image, { src: `${base}/late.png` }) })),
    )
    expect(codes).toEqual(['unsupported_prop'])
  })

  it('refuses a render while react-pdf could fetch a font or an emoji', async () => {
    const { tree } = expandDocument(
      h(() => onePage(h(Text, null, 'x 😀'))),
      {
        limits: DEFAULT_LIMITS,
        schemes: [],
      },
    )
    const run = () => renderTree(tree, { limits: DEFAULT_LIMITS, fonts: [] })
    Font.register({ family: 'Remote', src: `${base}/font.ttf` })
    try {
      expect(() => assertNoFetchingFonts()).toThrow(PdfError)
      await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
    } finally {
      delete (Font.getRegisteredFonts() as Record<string, unknown>)['Remote']
    }
    Font.registerEmojiSource({ url: `${base}/emoji/`, format: 'png' })
    try {
      await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
    } finally {
      Font.registerEmojiSource(null as unknown as Parameters<typeof Font.registerEmojiSource>[0])
    }
    expect(() => assertNoFetchingFonts()).not.toThrow()
  })
})

describe('links and text', () => {
  it.each([
    'javascript:app.alert(1)',
    'JAVASCRIPT:app.alert(1)',
    'java\nscript:app.alert(1)',
    'file:///etc/passwd',
    'data:text/html;base64,PHNjcmlwdD4=',
    'launch:calc.exe',
    '\\\\attacker\\share\\x.exe',
  ])('refuses the link %j on Link, Text src and href', async (target) => {
    const codes = await refusedCodes(() =>
      onePage(
        h(Link, { src: target }, 'a'),
        h('TEXT', { src: target }, 'b'),
        h('VIEW', { href: target }),
        h('IMAGE', { src: png(2, 2), href: target }),
      ),
    )
    // Only Link and Text carry links; anywhere else src/href are not props at all.
    expect(codes).toEqual(['unsafe_link', 'unsafe_link', 'unsupported_prop', 'unsupported_prop'])
  })

  it('renders hostile text as text: no script, no actions, no extra objects', async () => {
    const { service } = makeService()
    const hostile = [
      '/JavaScript (app.alert(1))',
      '<</S /Launch /F (calc.exe)>>',
      ') Tj ET /OpenAction << /S /JavaScript >>',
      '<script>alert(1)</script>',
      '${process.env.APP_KEY}',
      '{{constructor.constructor("return process")()}}',
    ]
    const document = await service.render(
      ({ lines }: { lines: string[] }) =>
        onePage(...lines.map((line, i) => h(Text, { key: i }, line))),
      { lines: hostile },
    )
    const text = pdfText(document.bytes)
    expect(text).not.toMatch(/\/S\s*\/JavaScript/)
    expect(text).not.toMatch(/\/S\s*\/Launch/)
    expect(text).not.toContain('/OpenAction')
    expect(text).not.toContain('/AA')
    expect(text).not.toContain('/Subtype /Image')
  })

  it('writes hostile metadata and page-number text as strings, never as PDF objects', async () => {
    const { service } = makeService()
    const hostile = ') /OpenAction << /S /JavaScript /JS (app.alert(1)) >> /AA << >> ('
    const document = await service.render(
      () =>
        h(
          Document,
          {
            title: hostile,
            author: hostile,
            subject: hostile,
            keywords: hostile,
            creator: hostile,
          },
          h(
            Page,
            null,
            h(Text, null, hostile),
            h(PageNumber, { format: `{pageNumber} ${'/'}Launch` }),
          ),
        ),
      {},
    )
    // The strings are in the file, escaped...
    expect(pdfText(document.bytes)).toContain('\\) /OpenAction')
    // ...and nothing outside a string acts.
    const syntax = pdfSyntax(document.bytes)
    for (const token of ['/OpenAction', '/JavaScript', '/JS', '/AA', '/Launch', '/AcroForm'])
      expect(syntax).not.toContain(token)
  })

  it('refuses form fields and document modes that would write actions into the file', async () => {
    const codes = await refusedCodes(() =>
      h(
        'DOCUMENT',
        { pageMode: 'useNone /OpenAction 1 0 R' },
        h(
          'PAGE',
          null,
          h(
            'FIELD_SET',
            { name: 'f' },
            h('TEXT_INPUT', { name: 'x', format: { type: 'date', param: '"); app.launchURL("x' } }),
          ),
          h('CHECKBOX', { name: 'c', onState: 'On /AA << /U 1 0 R >>' }),
          h('SELECT', { name: 's', select: ['a'] }),
        ),
      ),
    )
    expect(codes).toEqual([
      'invalid_prop',
      'unsupported_element',
      'unsupported_element',
      'unsupported_element',
    ])
  })

  it('a hostile component cannot print its data', async () => {
    const { service } = makeService()
    const Leaky = () => {
      throw new Error('card 4111 1111 1111 1111')
    }
    await expect(service.render(() => onePage(h(Leaky)), {})).rejects.toMatchObject({
      code: 'pdf_template_failed',
    })
    await expect(
      service.render(() => onePage(h(View, null, 'text outside Text')), {}),
    ).resolves.toMatchObject({ pages: 1 })
  })
})

describe('huge documents', () => {
  it('stops element floods, text floods and page floods before they finish', async () => {
    const { service } = makeService({
      limits: { maxNodes: 1000, maxTextLength: 10_000, maxPages: 5, timeoutMs: 20_000 },
    })
    const flood = (n: number) => () =>
      onePage(...Array.from({ length: n }, (_, i) => h(View, { key: i })))
    await expect(service.render(flood(5000), {})).rejects.toMatchObject({ code: 'pdf_too_large' })
    await expect(
      service.render(() => onePage(h(Text, null, 'x'.repeat(20_000))), {}),
    ).rejects.toMatchObject({ code: 'pdf_too_large' })
    await expect(
      service.render(() => onePage(h(Text, { style: { fontSize: 48 } }, 'word '.repeat(1900))), {}),
    ).rejects.toMatchObject({ code: 'pdf_too_large' })
  })

  it('refuses a PNG with a second header claiming a huge size', async () => {
    const codes = await refusedCodes(() => onePage(h(Image, { src: twoHeaders(6000, 6000) })))
    expect(codes).toEqual(['image_format'])
  })

  it('refuses a PNG whose data inflates far past its header, before decoding it', async () => {
    const { service } = makeService()
    const bomb = zlibBomb(64 * 1024 * 1024)
    expect(bomb.length).toBeLessThan(200_000)
    const started = performance.now()
    await expect(
      service.render(
        () => onePage(...Array.from({ length: 20 }, (_, i) => h(Image, { key: i, src: bomb }))),
        {},
      ),
    ).rejects.toMatchObject({ code: 'pdf_content_refused' })
    expect(performance.now() - started).toBeLessThan(30_000)
  })

  it('refuses a picture whose header claims a huge size', async () => {
    const codes = await refusedCodes(() =>
      onePage(h(Image, { src: png(1, 1, { width: 100_000, height: 100_000 }) })),
    )
    expect(codes).toEqual(['image_too_many_pixels'])
  })
})
