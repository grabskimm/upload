import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    // The content policy allows files from this site only, so nothing is inlined as a data: address.
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['landing.html', 'app.html'] },
  },
})
