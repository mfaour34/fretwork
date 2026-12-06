import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Main and preload build to CommonJS in out/main and out/preload; the renderer to out/renderer.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
  },
});
