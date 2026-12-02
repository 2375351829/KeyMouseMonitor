import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import { resolve } from 'path';

const reload = (options: { reload: () => void }) => options.reload();

export default defineConfig({
  base: './',
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        onstart: reload,
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['koffi'],
            },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart: reload,
        vite: {
          build: {
            outDir: 'dist-electron',
          },
        },
      },
      {
        entry: 'electron/workers/win32Collector.ts',
        onstart: reload,
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['koffi'],
              output: { entryFileNames: 'win32Collector.js' },
            },
          },
        },
      },
    ]),
  ],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        'overlay-key': resolve(__dirname, 'overlay-key.html'),
        'overlay-ripple': resolve(__dirname, 'overlay-ripple.html'),
      },
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
});
