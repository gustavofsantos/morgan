import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Tauri loads the dev server on a fixed port and serves `dist/` in builds.
export default defineConfig({
  plugins: [react(), {
    name: 'morgan-browser-origin',
    configureServer(server) {
      server.middlewares.use('/__morgan_dev', (req, res, next) => {
        if (!process.env.MORGAN_BRIDGE_URL || req.headers.origin !== `http://${req.headers.host}`) {
          res.statusCode = 403
          res.end('Forbidden')
          return
        }
        next()
      })
    },
  }],
  clearScreen: false,
  server: {
    port: 1420, strictPort: true,
    proxy: process.env.MORGAN_BRIDGE_URL ? {
      '/__morgan_dev': {
        target: process.env.MORGAN_BRIDGE_URL,
        changeOrigin: true,
        headers: { Authorization: `Bearer ${process.env.MORGAN_BROWSER_TOKEN}` },
      },
    } : undefined,
  },
  build: { target: 'es2022' },
  test: {
    environment: 'happy-dom',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Entry point, static icon markup, the dev-only telemetry sink, the perf overlay wiring and the Storybook
      // stories with their fake core are not product logic.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx', 'src/icons.tsx', 'src/telemetry*.ts', 'src/perf/perfHarness.ts', 'src/board/automerge.ts', 'src/test/**', 'src/**/*.stories.{ts,tsx}', 'src/stories/**'],
      thresholds: { statements: 80, lines: 80, functions: 80, branches: 70 },
    },
  },
})
