/**
 * The renderer versions the checks were written against (RFC-0032 §11).
 *
 * The checks in `template/` rest on what react-pdf does with each prop and source: which ones it
 * fetches, reads or writes into the file. Those behaviours live in react-pdf's own dependencies
 * (`@react-pdf/layout`, `render`, `image`, `font`, `primitives`, `pdfkit`), which it requires with
 * caret ranges, so an app could install a newer minor with a new fetch path. This package depends
 * on each exact version, and the render worker checks them at start: on any other version it
 * refuses to render instead of trusting checks written for different code.
 *
 * @module
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PdfError } from '../errors.ts'

/** Package → the exact version the checks were written against. */
export const RENDERER_VERSIONS: Readonly<Record<string, string>> = Object.freeze({
  '@react-pdf/renderer': '4.9.2',
  '@react-pdf/layout': '5.2.2',
  '@react-pdf/render': '4.7.2',
  '@react-pdf/image': '3.1.3',
  '@react-pdf/font': '4.2.0',
  '@react-pdf/primitives': '4.4.0',
  pdfkit: '0.21.0',
})

/** Who requires each package: resolution starts from its parent, as Node's would. */
const PARENT: Readonly<Record<string, string>> = {
  '@react-pdf/layout': '@react-pdf/renderer',
  '@react-pdf/render': '@react-pdf/renderer',
  '@react-pdf/font': '@react-pdf/renderer',
  '@react-pdf/primitives': '@react-pdf/renderer',
  pdfkit: '@react-pdf/renderer',
  '@react-pdf/image': '@react-pdf/layout',
}

/**
 * The installed versions, as react-pdf itself would load them.
 *
 * @example
 * installedVersions()['@react-pdf/layout'] // '5.2.2'
 */
export function installedVersions(from: string = import.meta.url): Record<string, string> {
  const files = new Map<string, string>()
  const locate = (name: string): string => {
    const known = files.get(name)
    if (known !== undefined) return known
    const parent = PARENT[name]
    const require = createRequire(parent === undefined ? from : locate(parent))
    const file = manifestOf(name, require.resolve(name))
    files.set(name, file)
    return file
  }
  const out: Record<string, string> = {}
  for (const name of Object.keys(RENDERER_VERSIONS))
    out[name] = read(locate(name)).version ?? 'unknown'
  return out
}

function read(file: string): { readonly name?: string; readonly version?: string } {
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  return {
    ...(typeof manifest['name'] === 'string' ? { name: manifest['name'] } : {}),
    ...(typeof manifest['version'] === 'string' ? { version: manifest['version'] } : {}),
  }
}

/**
 * The package.json of the package whose entry is `entry`: walk up from the entry to the first
 * manifest with that name (`<name>/package.json` itself may be hidden by an exports map).
 */
function manifestOf(name: string, entry: string): string {
  let dir = dirname(entry)
  for (;;) {
    const file = join(dir, 'package.json')
    try {
      if (read(file).name === name) return file
    } catch {
      // No manifest here: keep walking.
    }
    const parent = dirname(dir)
    if (parent === dir) throw new Error(`No package.json found for ${name}.`)
    dir = parent
  }
}

/**
 * Fail closed unless every renderer package is the expected version.
 *
 * @throws PdfError `pdf_render_failed` naming the package and both versions
 * @example
 * assertRendererVersions(installedVersions())
 */
export function assertRendererVersions(installed: Readonly<Record<string, string>>): void {
  for (const [name, expected] of Object.entries(RENDERER_VERSIONS)) {
    const found = installed[name]
    if (found !== expected)
      throw new PdfError('pdf_render_failed', {
        message: `${name} ${String(found).slice(0, 32)} is installed, but @strutvane/pdf was checked against ${expected}.`,
        hint: `Reinstall so ${name}@${expected} is used (npm ls ${name} shows who pulls another version), or upgrade @strutvane/pdf.`,
      })
  }
}
