import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Tauri loads the dev server on a fixed port and serves `dist/` in builds.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022' },
  test: {
    environment: 'happy-dom',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Entry point, static icon markup, the dev-only telemetry sink and the perf overlay wiring are not product logic.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx', 'src/icons.tsx', 'src/telemetry*.ts', 'src/perf/perfHarness.ts', 'src/board/automerge.ts', 'src/test/**'],
      thresholds: { statements: 80, lines: 80, functions: 80, branches: 70 },
    },
  },
})
