import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    provider: 'src/provider.ts',
    installer: 'src/installer.ts',
    // The render worker's entry: loaded by URL from the pool (src/render/pool.ts), not imported.
    'render-worker': 'src/render/worker.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  dts: true,
  sourcemap: true,
  clean: true,
  // The framework and React are peers: an app has exactly one copy of each (container tokens and
  // React's element symbols rely on it). The renderer is a dependency, resolved from node_modules.
  deps: { neverBundle: [/^@strutvane\//, /^react($|\/)/, /^@react-pdf\//] },
})
