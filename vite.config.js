import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  plugins: [vue(), viteSingleFile()],
  server: {
    port: 3000,
    open: true,
  },
  build: {
    outDir: 'dist',
  },
  define: {
    'global': 'globalThis',
    'process.env.NODE_ENV': '"production"',
  },
  resolve: {
    alias: {
      crypto: 'crypto-browserify',
      stream: 'stream-browserify',
      events: 'events',
      timers: 'timers-browserify',
      vm: 'vm-browserify',
      util: 'util',
    },
  },
})
