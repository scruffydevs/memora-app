import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API calls go to the local API (npm start in the repo root).
// `vite build --mode app` makes the Android app's screens: served by the backend under /app, signing in with a token instead of a
// cookie, and calling the same server it was loaded from. The APK only opens that address, so web changes reach phones without a new APK.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  ...(mode === 'app' ? { base: '/app/', define: { 'import.meta.env.VITE_APP_MODE': JSON.stringify('1') } } : {}),
  server: { fs: { allow: ['..'] }, proxy: { '/api': process.env.API_URL || 'http://localhost:3000', '/health': process.env.API_URL || 'http://localhost:3000' } },
}));
