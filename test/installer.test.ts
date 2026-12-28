/**
 * The installer through the framework's real installer kit on a skeleton-shaped app: what it
 * writes, idempotence, a clean uninstall, and a config stub that resolves to the defaults.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkIdempotent, runInstaller } from '@strutvane/framework/devkit'
import { describe, expect, it } from 'vitest'
import { CONFIG_PATH, CONFIG_SOURCE } from '../src/install/stubs.ts'
import installerDefault, { installer } from '../src/installer.ts'
import { DEFAULT_LIMITS } from '../src/limits.ts'
import { resolveSettings } from '../src/settings.ts'
import { tempDir } from './helpers/fixtures.ts'

const PROVIDERS = `// The service providers that run at boot.
import type { AnyProvider } from '@strutvane/framework'
import { AppServiceProvider } from '../app/providers/app.provider.ts'

const providers: readonly AnyProvider[] = [AppServiceProvider]

export default providers
`

const CONFIG_INDEX = `import type { ConfigFiles } from '@strutvane/framework'
import app from './app.ts'

export default { app } satisfies ConfigFiles
`

function skeleton(): string {
  const root = tempDir('pdf-install-')
  for (const dir of ['bootstrap', 'config']) mkdirSync(join(root, dir), { recursive: true })
  writeFileSync(join(root, 'bootstrap', 'providers.ts'), PROVIDERS)
  writeFileSync(join(root, 'config', 'index.ts'), CONFIG_INDEX)
  writeFileSync(join(root, '.env'), 'APP_NAME=Shop\n')
  writeFileSync(join(root, '.env.example'), 'APP_NAME=\n')
  writeFileSync(join(root, 'package.json'), '{ "name": "shop", "private": true }\n')
  return root
}

const read = (root: string, path: string): string => readFileSync(join(root, path), 'utf8')

describe('installer', () => {
  it('writes config and lists the provider and config, without env keys', async () => {
    const root = skeleton()
    const result = await runInstaller(installer, { projectRoot: root })
    expect(result.committed).toBe(true)
    expect(read(root, CONFIG_PATH)).toBe(CONFIG_SOURCE)
    expect(read(root, '.env')).toBe('APP_NAME=Shop\n')
    expect(read(root, '.env.example')).toBe('APP_NAME=\n')
    expect(read(root, 'bootstrap/providers.ts')).toContain(
      "import { PdfServiceProvider } from '@strutvane/pdf/provider'",
    )
    expect(read(root, 'bootstrap/providers.ts')).toMatch(
      /\[AppServiceProvider, PdfServiceProvider\]/,
    )
    expect(read(root, 'config/index.ts')).toContain("import pdf from './pdf.ts'")
    expect(installerDefault).toBe(installer)
  })

  it('is idempotent and keeps the app’s own config', async () => {
    const root = skeleton()
    mkdirSync(join(root, 'config'), { recursive: true })
    writeFileSync(join(root, CONFIG_PATH), '// mine\nexport default {}\n')
    await runInstaller(installer, { projectRoot: root })
    expect(read(root, CONFIG_PATH)).toBe('// mine\nexport default {}\n')
    expect(await checkIdempotent(installer, { projectRoot: root })).toEqual([])
  })

  it('uninstalls the provider and config entry and keeps the config file', async () => {
    const root = skeleton()
    await runInstaller(installer, { projectRoot: root })
    await runInstaller(installer, { projectRoot: root, mode: 'uninstall' })
    expect(read(root, 'bootstrap/providers.ts')).toBe(PROVIDERS)
    expect(read(root, 'config/index.ts')).toBe(CONFIG_INDEX)
    expect(read(root, CONFIG_PATH)).toBe(CONFIG_SOURCE)
  })

  it('writes a config that resolves to the defaults', () => {
    const body = CONFIG_SOURCE.replace(/^import .*$/m, '')
      .replace('export default defineConfig(() => (', 'return (')
      .replace(/\)\)\s*$/, ')')
    const value: unknown = new Function(body)()
    const settings = resolveSettings(value)
    expect(settings.driver).toBe('react-pdf')
    expect(settings.limits).toEqual(DEFAULT_LIMITS)
    expect(settings.queue).toEqual({ connection: null, queue: null, tries: 3, timeout: 120 })
  })
})
