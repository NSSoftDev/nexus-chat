/**
 * Vite config.
 *   npm run dev         → http://localhost:5173; /api and /socket.io proxied to the Node.js API
 *   npm run build       → dist/ talking to the API (VITE_API_URL or same origin)
 *   npm run build:demo  → dist/ that runs entirely in the browser (.env.demo):
 *                         localStorage data, BroadcastChannel between tabs, scripted teammates
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = process.env.API_PROXY || 'http://localhost:4000';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'demo' ? './' : '/',
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: true },
      '/socket.io': { target: api, ws: true, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 600 },
}));
