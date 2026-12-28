/**
 * The provider in a real booted v2 `Application`: config read and checked, `pdf()` bound, errors
 * registered, fonts read at boot, the render job registered on the app's queue, storage through
 * the app's own disks.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Application, defineConfig, StorageManagerToken } from '@strutvane/framework'
import { ErrorRegistryToken, LoggerToken } from '@strutvane/framework/core'
import { QueueManagerToken } from '@strutvane/framework/queue'
import { afterEach, describe, expect, it } from 'vitest'
import { pdf } from '../src/pdf.ts'
import providerDefault, { PdfServiceProvider, PdfServiceToken } from '../src/provider.ts'
import { RENDER_JOB_NAME } from '../src/service.ts'
import { LinesPdf, MemoryLogger, tempDir } from './helpers/fixtures.ts'

const APP_KEY = `base64:${randomBytes(32).toString('base64')}`
const apps: Application[] = []

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown()
})

async function boot(
  pdfConfig?: unknown,
  files: Record<string, string | Uint8Array> = {},
  more: Record<string, Record<string, unknown>> = {},
) {
  const basePath = tempDir('pdf-app-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(basePath, path, '..'), { recursive: true })
    writeFileSync(join(basePath, path), content)
  }
  const app = Application.configure({
    basePath,
    env: { APP_ENV: 'testing', APP_KEY, APP_URL: 'http://localhost' },
  })
    .withConfig({
      app: defineConfig(() => ({
        name: 'pdf',
        env: 'testing',
        debug: false,
        url: 'http://localhost',
        key: APP_KEY,
      })),
      ...(pdfConfig === undefined
        ? {}
        : { pdf: defineConfig(() => pdfConfig as Record<string, unknown>) }),
      ...Object.fromEntries(
        Object.entries(more).map(([name, value]) => [name, defineConfig(() => value)]),
      ),
    })
    .withProviders([PdfServiceProvider])
    .create()
  const logger = new MemoryLogger()
  app.container.value(LoggerToken, logger)
  apps.push(app)
  await app.boot()
  return { app, logger, basePath }
}

describe('PdfServiceProvider', () => {
  it('binds the service, registers errors and the render job', async () => {
    const { app } = await boot({ limits: { maxPages: 3 } })
    expect(providerDefault).toBe(PdfServiceProvider)
    const service = app.make(PdfServiceToken)
    expect(service.settings.limits.maxPages).toBe(3)
    expect(app.make(PdfServiceToken)).toBe(service)
    const provider = new PdfServiceProvider()
    expect(provider.settings).toBeUndefined()
    expect(await app.run(async () => pdf())).toBe(service)
    expect(app.make(ErrorRegistryToken).get('pdf_too_large')?.status).toBe(413)
    expect(app.make(QueueManagerToken).jobs.get(RENDER_JOB_NAME)?.name).toBe(RENDER_JOB_NAME)
  })

  it('renders and stores through the app’s own disks', async () => {
    const { app } = await boot()
    const file = await app.run(() =>
      pdf().store(LinesPdf, { lines: ['a'] }, { key: 'invoices/1.pdf' }),
    )
    expect(file.contentType).toBe('application/pdf')
    expect(await app.make(StorageManagerToken).disk().exists('invoices/1.pdf')).toBe(true)
  })

  it('queues a render on the app’s queue', async () => {
    const { app } = await boot()
    const service = app.make(PdfServiceToken)
    service.template('lines', LinesPdf)
    const id = await app.run(() =>
      service.queue('lines', { lines: ['a'] }, { key: 'queued/1.pdf' }),
    )
    expect(typeof id).toBe('string')
    // The testing queue runs jobs at once: the file is there.
    expect(await app.make(StorageManagerToken).disk().exists('queued/1.pdf')).toBe(true)
  })

  it('fails the boot on bad config and missing fonts', async () => {
    await expect(boot({ nope: 1 })).rejects.toMatchObject({ cause: { code: 'pdf_invalid_config' } })
    await expect(
      boot({ fonts: [{ family: 'Inter', src: 'resources/fonts/missing.ttf' }] }),
    ).rejects.toMatchObject({
      cause: { code: 'pdf_invalid_config' },
    })
  })

  it('reads fonts at boot', async () => {
    const { app } = await boot(
      { fonts: [{ family: 'Brand', src: 'resources/fonts/brand.ttf' }] },
      { 'resources/fonts/brand.ttf': new Uint8Array([0, 1, 0, 0]) },
    )
    const service = app.make(PdfServiceToken)
    expect(service.settings.fonts[0]?.family).toBe('Brand')
    expect(service.fonts).toEqual([
      expect.objectContaining({ family: 'Brand', src: 'data:font/ttf;base64,AAEAAA==' }),
    ])
  })

  it("refuses tenants' keys outside a tenant context when config/tenancy.ts enables tenancy", async () => {
    const key = 'tenants/01937e2a-0000-7000-8000-00000000000b/x.pdf'
    const on = await boot(undefined, {}, { tenancy: { enabled: true } })
    await expect(
      on.app.run(() => pdf().store(LinesPdf, { lines: ['a'] }, { key })),
    ).rejects.toMatchObject({ code: 'pdf_invalid_target' })
    const off = await boot(undefined, {}, { tenancy: { enabled: false } })
    await expect(
      off.app.run(() => pdf().store(LinesPdf, { lines: ['a'] }, { key })),
    ).resolves.toBeDefined()
  })

  it('says pdf_not_installed without the provider', async () => {
    const bare = Application.configure({
      basePath: tempDir(),
      env: { APP_ENV: 'testing' },
    }).create()
    await expect(bare.run(async () => pdf())).rejects.toMatchObject({ code: 'pdf_not_installed' })
  })
})
