import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'

const root = fileURLToPath(new URL('../', import.meta.url))
const apiPort = loadEnv('development', root, 'LOOM_API_PORT').LOOM_API_PORT || '8000'

export default defineConfig({
  plugins: [react()],
  server: {
    // Windows Docker bind mounts do not reliably emit file change events.
    watch: { usePolling: true, interval: 500 },
    proxy: { '/api': process.env.VITE_API_PROXY_TARGET || `http://127.0.0.1:${apiPort}` },
  },
})

