/**
 * The renderer stays in the render worker (RFC-0032 §4, §14 Q2): nothing the app's thread
 * imports (the main entry, the provider, the installer) loads `@react-pdf/renderer`, pdfkit, the
 * layout engine, the reconciler or react-pdf's global `Font` store. Checked on the source graph
 * (every static and dynamic import, followed through relative paths), so a new import anywhere
 * on the main side fails here. The gate builds after the tests, so the built entries are not
 * checked here (a dist check would read the previous build).
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** The only renderer part the app's thread may load: plain element type names. */
const ALLOWED = new Set(['@react-pdf/primitives'])

/** Runtime imports of a source file (type-only imports are erased and skipped). */
function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const out: string[] = []
  const statics = /^\s*(import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm
  for (const match of source.matchAll(statics)) if (match[2] !== undefined) out.push(match[2])
  for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g))
    if (match[1] !== undefined) out.push(match[1])
  return out
}

/** Every bare package a module loads, following relative imports. */
function packagesFrom(entry: string): Map<string, string> {
  const seen = new Set<string>()
  const packages = new Map<string, string>()
  const visit = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    for (const specifier of importsOf(file)) {
      if (specifier.startsWith('.')) visit(join(dirname(file), specifier))
      else if (!specifier.startsWith('node:')) packages.set(specifier, file)
    }
  }
  visit(join(ROOT, entry))
  return packages
}

describe('the app thread', () => {
  it.each(['src/index.ts', 'src/provider.ts', 'src/installer.ts'])(
    '%s loads no renderer part but the primitives',
    (entry) => {
      const loaded = packagesFrom(entry)
      const renderer = [...loaded.keys()].filter(
        (name) =>
          (name.startsWith('@react-pdf/') && !ALLOWED.has(name)) ||
          ['pdfkit', 'png-js', 'jay-peg'].includes(name),
      )
      expect(
        renderer,
        `imported from ${renderer.map((name) => loaded.get(name)).join(', ')}`,
      ).toEqual([])
    },
  )

  it('the worker side does load the renderer (the check above sees real imports)', () => {
    expect([...packagesFrom('src/render/worker.ts').keys()]).toContain('@react-pdf/renderer')
  })
})
