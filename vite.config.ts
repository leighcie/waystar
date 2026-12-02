import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works under any sub-path (e.g. GitHub Pages /waystar/).
  base: './',
  server: { port: 5173, open: false },
  build: { target: 'es2022', sourcemap: true },
  test: { environment: 'node' },
} as any);
