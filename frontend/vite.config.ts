import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/generate_timeline': 'https://history-timeline-api.onrender.com',
      '/blowup_event': 'https://history-timeline-api.onrender.com'
    },
  },
})
