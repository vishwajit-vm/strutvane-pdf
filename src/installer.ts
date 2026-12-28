/**
 * `@strutvane/pdf/installer`: what `node strut install:pdf` (and `node strut add pdf`) does to an
 * app. Declared in package.json `strutvane.installer`.
 *
 * Install writes `config/pdf.ts` (never overwriting yours) and lists `PdfServiceProvider` in
 * `bootstrap/providers.ts` and `pdf` in `config/index.ts` (the devkit's `AppPatcher`: a file it
 * doesn't recognise is left alone and the lines to add are printed). No `.env` keys, no
 * migrations, no routes. Every step is idempotent and independent of other packages, so the
 * install order never changes the result (ECOSYSTEM rule 3).
 *
 * Uninstall removes the provider and the config-index entry and keeps the config file.
 *
 * @module
 */
import type { DevkitInstallContext, DevkitInstaller } from '@strutvane/framework/devkit'
import { CONFIG_PATH, CONFIG_SOURCE } from './install/stubs.ts'

const PROVIDER = { specifier: '@strutvane/pdf/provider', name: 'PdfServiceProvider' }
const CONFIG = { specifier: './pdf.ts', name: 'pdf' }

/**
 * The installer (see the module docs).
 *
 * @example
 * await runInstaller(installer, { projectRoot: '/srv/shop' })
 */
export const installer: DevkitInstaller = {
  name: '@strutvane/pdf',
  description: 'PDFs from React templates: config and provider',
  async install(ctx: DevkitInstallContext): Promise<void> {
    if (await ctx.fs.exists(CONFIG_PATH)) ctx.log.info(`${CONFIG_PATH} exists; kept as it is.`)
    else await ctx.fs.write(CONFIG_PATH, CONFIG_SOURCE)
    await ctx.app.addProvider(PROVIDER)
    await ctx.app.addConfig(CONFIG)
    ctx.log.info(
      'Write a template with the primitives from @strutvane/pdf and render it with pdf().render(Template, props).',
    )
  },
  async uninstall(ctx: DevkitInstallContext): Promise<void> {
    await ctx.app.removeProvider(PROVIDER)
    await ctx.app.removeConfig(CONFIG)
    ctx.log.info(`Kept ${CONFIG_PATH}. Remove it yourself if you no longer need it.`)
  },
}

export default installer
