import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Tout tient dans une seule page : elle s'ouvre d'un double-clic, sans serveur ni installation.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  worker: { format: 'iife', rollupOptions: { output: { codeSplitting: false } } },
  build: { target: 'es2023', chunkSizeWarningLimit: 6000 },
  test: { include: ['tests/**/*.test.ts'] },
});
