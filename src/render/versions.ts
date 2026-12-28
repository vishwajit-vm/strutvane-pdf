/**
 * The renderer versions the checks were written against (RFC-0032 §11).
 *
 * The checks in `template/` rest on what react-pdf does with each prop and source: which ones it
 * fetches, reads or writes into the file. Those behaviours live in react-pdf's own dependencies
 * (`@react-pdf/layout`, `render`, `image`, `font`, `primitives`, `reconciler`, `fns`,
 * `pdfkit`), several of which it requires with caret ranges, so an app could install a newer minor with a new fetch path. This package depends
 * on each exact version, and the render worker checks them at start: on any other version it
 * refuses to render instead of trusting checks written for different code.
 *
 * @module
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PdfError } from '../errors.ts'

/**
 * Each package the checks rely on: a label, the package name, the package that requires it (its
 * copy is the one resolved from there, as Node would), and the exact version. A package required
 * from two places is checked from both, since npm may install two copies.
 */
const PACKAGES: readonly (readonly [
  label: string,
  name: string,
  parent: string | undefined,
  version: string,
])[] = [
  ['@react-pdf/renderer', '@react-pdf/renderer', undefined, '4.9.2'],
  ['@react-pdf/layout', '@react-pdf/layout', '@react-pdf/renderer', '5.2.2'],
  ['@react-pdf/render', '@react-pdf/render', '@react-pdf/renderer', '4.7.2'],
  ['@react-pdf/font', '@react-pdf/font', '@react-pdf/renderer', '4.2.0'],
  ['@react-pdf/primitives', '@react-pdf/primitives', '@react-pdf/renderer', '4.4.0'],
  ['@react-pdf/reconciler', '@react-pdf/reconciler', '@react-pdf/renderer', '2.0.0'],
  ['@react-pdf/fns', '@react-pdf/fns', '@react-pdf/renderer', '3.1.3'],
  ['pdfkit', 'pdfkit', '@react-pdf/renderer', '0.21.0'],
  ['@react-pdf/image', '@react-pdf/image', '@react-pdf/layout', '3.1.3'],
  ['@react-pdf/stylesheet', '@react-pdf/stylesheet', '@react-pdf/layout', '6.3.4'],
  ['@react-pdf/textkit', '@react-pdf/textkit', '@react-pdf/layout', '7.1.0'],
  ['@react-pdf/fns (layout)', '@react-pdf/fns', '@react-pdf/layout', '3.1.3'],
  ['@react-pdf/fns (render)', '@react-pdf/fns', '@react-pdf/render', '3.1.3'],
  ['@react-pdf/textkit (render)', '@react-pdf/textkit', '@react-pdf/render', '7.1.0'],
  ['@react-pdf/svg', '@react-pdf/svg', '@react-pdf/image', '1.1.1'],
  ['png-js', 'png-js', '@react-pdf/image', '3.2.0'],
  ['png-js (pdfkit)', 'png-js', 'pdfkit', '3.2.0'],
  ['jay-peg', 'jay-peg', '@react-pdf/image', '1.1.2'],
]

/** Label → the exact version the checks were written against. */
export const RENDERER_VERSIONS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(PACKAGES.map(([label, , , version]) => [label, version])),
)

/**
 * The installed versions, as react-pdf itself would load them.
 *
 * @example
 * installedVersions()['@react-pdf/layout'] // '5.2.2'
 */
export function installedVersions(from: string = import.meta.url): Record<string, string> {
  // Package name → its package.json, per parent package.json it was resolved from.
  const files = new Map<string, string>()
  const locate = (name: string, parent: string | undefined): string => {
    const base = parent === undefined ? from : locate(parent, parentOf(parent))
    const cacheKey = `${base}\u0000${name}`
    const known = files.get(cacheKey)
    if (known !== undefined) return known
    const file = manifestOf(name, createRequire(base).resolve(name))
    files.set(cacheKey, file)
    return file
  }
  const out: Record<string, string> = {}
  for (const [label, name, parent] of PACKAGES)
    out[label] = read(locate(name, parent)).version ?? 'unknown'
  return out
}

/** The parent of a package listed under its own name (the first entry for it). */
function parentOf(name: string): string | undefined {
  return PACKAGES.find(([label]) => label === name)?.[2]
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
        detail: 'renderer_version',
        hint: 'renderer_version',
        params: { name, found: String(found).slice(0, 32), expected },
      })
  }
}
