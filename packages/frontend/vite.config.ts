import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { thirdPartyNotices } from './vite-licenses.ts';

const rootPkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'),
) as {
  version: string;
};

export default defineConfig({
  plugins: [react(), thirdPartyNotices()],
  define: {
    __AIDIT_VERSION__: JSON.stringify(rootPkg.version),
  },
  resolve: {
    alias: [
      // monaco-editor vendors its own (vulnerable) DOMPurify, which the pnpm override cannot
      // reach. Point it at the installed package instead.
      { find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' },
    ],
  },
  build: {
    // Monaco is bundled locally (no CDN) and loaded on demand by MonacoEditor.
    chunkSizeWarningLimit: 4000,
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:3001',
        ws: true,
      },
    },
  },
});
