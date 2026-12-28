import { defineConfig, mergeConfig } from 'vitest/config'
import { sharedConfig } from './vitest.shared.ts'

// Every suite runs without Docker: real renders through @react-pdf/renderer (in worker threads
// and in process), a real booted Application for the provider, the queue and the installer kit.
export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // A real render takes a few hundred milliseconds on a quiet machine and several seconds on a
      // loaded one (a shared laptop, a busy CI runner). A hung test still fails, later.
      testTimeout: 60_000,
      hookTimeout: 60_000,
      coverage: {
        // The worker's entry (and the console silencer it imports) runs in a worker thread, which V8 coverage of the test thread can't
        // see; it is plumbing only (render/tree.ts does the work, tested in-thread) and its
        // paths are exercised by test/pool.test.ts through real workers.
        exclude: [
          'src/**/*.test.ts',
          'src/**/index.ts',
          'src/render/worker.ts',
          'src/render/quiet.ts',
        ],
      },
    },
  }),
)
