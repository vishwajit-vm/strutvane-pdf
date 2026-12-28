import { defineConfig, mergeConfig } from 'vitest/config'
import { sharedConfig } from './vitest.shared.ts'

// Every suite runs without Docker: real renders through @react-pdf/renderer in process, a real
// booted Application for the provider, the queue and the installer kit.
export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      // A real render takes a few hundred milliseconds on a quiet machine and several seconds on a
      // loaded one (a shared laptop, a busy CI runner). A hung test still fails, later.
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  }),
)
