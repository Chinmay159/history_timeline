import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/generate_timeline': 'http://127.0.0.1:8000',
      '/blowup_event': 'http://127.0.0.1:8000',
      '/geocode': 'http://127.0.0.1:8000'
    },
  },
})
