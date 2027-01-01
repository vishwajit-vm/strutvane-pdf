/**
 * Storing PDFs and reading images through framework disks: private by default, confined to the
 * current tenant, keys checked before any work, image reads bounded and checked.
 */
import { tenantPrefix } from '@strutvane/framework'
import { runWithTenant } from '@strutvane/framework/database'
import { describe, expect, it, vi } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { jpegHeader, LinesPdf, makeService, png } from './helpers/fixtures.ts'

const TENANT_A = '01937e2a-0000-7000-8000-00000000000a'
const TENANT_B = '01937e2a-0000-7000-8000-00000000000b'

async function failure(work: Promise<unknown>): Promise<PdfError> {
  try {
    await work
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

describe('store', () => {
  it('writes a private PDF to the default disk, idempotently', async () => {
    const { service, storage } = makeService()
    const file = await service.store(LinesPdf, { lines: ['a'] }, { key: 'invoices/inv-1.pdf' })
    expect(file).toMatchObject({
      key: 'invoices/inv-1.pdf',
      contentType: 'application/pdf',
      visibility: 'private',
    })
    const again = await service.store(
      LinesPdf,
      { lines: ['a', 'b'] },
      { key: 'invoices/inv-1.pdf' },
    )
    expect(again.key).toBe(file.key)
    const stored = new Uint8Array(
      await new Response(await storage.disk().get('invoices/inv-1.pdf')).arrayBuffer(),
    )
    expect(new TextDecoder().decode(stored.subarray(0, 5))).toBe('%PDF-')
  })

  it('uses the configured disk, a chosen disk, and public visibility when asked', async () => {
    const { service, storage } = makeService({ disk: 'other' })
    await service.store(LinesPdf, { lines: ['a'] }, { key: 'a.pdf' })
    expect(await storage.disk('other').exists('a.pdf')).toBe(true)
    expect(await storage.disk('local').exists('a.pdf')).toBe(false)
    const file = await service.store(
      LinesPdf,
      { lines: ['a'] },
      { key: 'b.pdf', disk: 'local', visibility: 'public' },
    )
    expect(file.visibility).toBe('public')
    expect(await storage.disk('local').exists('b.pdf')).toBe(true)
  })

  it('stays inside the current tenant', async () => {
    const { service, storage } = makeService()
    await runWithTenant(TENANT_A, () =>
      service.store(LinesPdf, { lines: ['a'] }, { key: 'invoices/1.pdf' }),
    )
    const root = storage.disk()
    expect(await root.exists(`${tenantPrefix(TENANT_A)}invoices/1.pdf`.replace('//', '/'))).toBe(
      true,
    )
    expect(await root.exists('invoices/1.pdf')).toBe(false)
    expect(
      await runWithTenant(TENANT_A, () => storage.forTenant(TENANT_A).exists('invoices/1.pdf')),
    ).toBe(true)
    expect(await storage.forTenant(TENANT_B).exists('invoices/1.pdf')).toBe(false)
    await root.put('branding/logo.png', png(2, 2))
    const error = await failure(runWithTenant(TENANT_B, () => service.image('branding/logo.png')))
    expect(error.issues[0]?.code).toBe('image_not_found')
  })

  it("refuses tenants' keys outside a tenant context", async () => {
    const { service, storage } = makeService()
    const theirs = `${tenantPrefix(TENANT_B)}invoices/1.pdf`.replace('//', '/')
    await storage.disk().put(theirs.replace(/\.pdf$/, '.png'), png(2, 2))
    for (const key of [theirs, theirs.toUpperCase()]) {
      const error = await failure(service.store(LinesPdf, { lines: ['a'] }, { key }))
      expect(error.code).toBe('pdf_invalid_target')
    }
    const image = await failure(service.image(theirs.replace(/\.pdf$/, '.png')))
    expect(image.code).toBe('pdf_invalid_target')
    expect(await storage.disk().exists(theirs)).toBe(false)
    await expect(
      service.store(LinesPdf, { lines: ['a'] }, { key: 'reports/tenantsless.pdf' }),
    ).resolves.toMatchObject({ key: 'reports/tenantsless.pdf' })
    await expect(
      runWithTenant(TENANT_A, () =>
        service.store(LinesPdf, { lines: ['a'] }, { key: 'tenants/own-folder.pdf' }),
      ),
    ).resolves.toBeDefined()
  })

  it.each(['../escape.pdf', '/abs.pdf', 'a//b.pdf', '', 'C:\\x.pdf', 'a/../../b.pdf'])(
    'refuses the key %j before rendering',
    async (key) => {
      const { service, logger } = makeService()
      const error = await failure(service.store(LinesPdf, { lines: ['a'] }, { key }))
      expect(error.code).toBe('pdf_invalid_target')
      expect(logger.entries).toEqual([])
    },
  )

  it('refuses an unknown disk, a non-string key and a bad visibility', async () => {
    const { service } = makeService()
    expect(
      (await failure(service.store(LinesPdf, { lines: ['a'] }, { key: 'a.pdf', disk: 'nope' })))
        .message,
    ).toContain('nope')
    expect(
      (await failure(service.store(LinesPdf, { lines: ['a'] }, { key: 1 as unknown as string })))
        .code,
    ).toBe('pdf_invalid_target')
    expect(
      (
        await failure(
          service.store(
            LinesPdf,
            { lines: ['a'] },
            { key: 'a.pdf', visibility: 'world' as 'public' },
          ),
        )
      ).code,
    ).toBe('pdf_invalid_target')
  })
})

describe('image', () => {
  it('reads and checks images', async () => {
    const { service, storage } = makeService()
    const bytes = png(3, 3)
    await storage.disk().put('logo.png', bytes)
    expect(await service.image('logo.png')).toEqual(bytes)
    await storage.disk('other').put('photo.jpg', jpegHeader(4, 4))
    expect((await service.image('photo.jpg', { disk: 'other' })).length).toBe(
      jpegHeader(4, 4).length,
    )
  })

  it('refuses missing, oversized, foreign-format and huge-pixel images', async () => {
    const { service, storage } = makeService({
      limits: { maxImageBytes: 200, maxImagePixels: 100 },
    })
    const disk = storage.disk()
    await disk.put('big.png', new Uint8Array(500))
    await disk.put('page.html', new TextEncoder().encode('<html>'))
    await disk.put('wide.png', png(1, 1, { width: 200, height: 1 }))
    const codes = []
    for (const key of ['missing.png', 'big.png', 'page.html', 'wide.png'])
      codes.push((await failure(service.image(key))).issues[0]?.code)
    expect(codes).toEqual([
      'image_not_found',
      'image_too_large',
      'image_format',
      'image_too_many_pixels',
    ])
    expect((await failure(service.image('../x.png'))).code).toBe('pdf_invalid_target')
  })

  it('passes other storage errors through', async () => {
    const { service, storage } = makeService()
    // Framework 0.8 hands out every disk wrapped as a `Filesystem` (RFC-0048), and the wrapper
    // refuses assignments, so the test swaps the disk the manager returns instead of its `get`.
    const disk = storage.disk()
    const offline = new Proxy(disk, {
      get: (target, property, receiver) =>
        property === 'get'
          ? async () => {
              throw new Error('disk offline')
            }
          : Reflect.get(target, property, receiver),
    })
    const spy = vi.spyOn(storage, 'disk').mockReturnValue(offline)
    try {
      await expect(service.image('a.png')).rejects.toThrow('disk offline')
    } finally {
      spy.mockRestore()
    }
  })
})
