import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'happy-dom',
    include: ['frontend/*/src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['frontend/*/src/**/*.{ts,tsx}'],
      // Generated types and the Tauri adapter (exercised in the real app) are not product logic,
      // and stories (smoke-tested by stories.test.tsx) are not tests: they don't count toward coverage.
      exclude: [
        '**/*.test.{ts,tsx}', 'frontend/protocol/**', 'frontend/client-tauri/**', '**/icons.tsx',
        '**/*.stories.tsx', 'frontend/app/src/stories/**',
      ],
      thresholds: { statements: 80, lines: 80, functions: 80, branches: 70 },
    },
  },
})
