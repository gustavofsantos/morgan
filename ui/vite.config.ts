import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Tauri loads the dev server on a fixed port and serves `dist/` in builds.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022' },
})
