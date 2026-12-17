import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the API runs on :5004; the dev server forwards /api calls to it.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:5004' } },
  // The CSP allows fonts and images from 'self' only: never inline assets (small font subsets) as data: URIs.
  build: { assetsInlineLimit: 0 },
})
