import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Development: the app runs on 5173 and forwards /api to the backend, so the browser sees a single origin
// (no CORS, and it also works from another device via http://<this-pc>:5173).
// Set VITE_PROXY_TARGET if the backend is not on http://localhost:5000.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_PROXY_TARGET || 'http://localhost:5000';
  const proxy = { '/api': { target, changeOrigin: false, xfwd: true } }; // xfwd: the API sees the real client IP (rate limiting)
  return {
    plugins: [react()],
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 5173, strictPort: true, proxy },
  };
});
