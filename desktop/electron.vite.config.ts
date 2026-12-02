import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The apitool core in the repository root: the main process runs its operations, and the renderer checks a spec with it.
const apitool = resolve(__dirname, '../src')

export default defineConfig({
  main: {
    resolve: {
      alias: { '@apitool': apitool }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared'),
        '@apitool': apitool
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
