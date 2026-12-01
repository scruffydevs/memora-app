import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A short build stamp (the commit and the day) shown on the patient screens, so anyone can see which version a phone is really running.
let sha = 'dev'; try { sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'; } catch { /* no git here */ }
const BUILD = `${sha} ${new Date().toISOString().slice(0, 10)}`;

// In development, API calls go to the local API (npm start in the repo root).
// `vite build --mode app` makes the Android app's screens: served by the backend under /app, signing in with a token instead of a
// cookie, and calling the same server it was loaded from. The APK only opens that address, so web changes reach phones without a new APK.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: { __BUILD__: JSON.stringify(BUILD), ...(mode === 'app' ? { 'import.meta.env.VITE_APP_MODE': JSON.stringify('1') } : {}) },
  ...(mode === 'app' ? { base: '/app/' } : {}),
  server: { fs: { allow: ['..'] }, proxy: { '/api': process.env.API_URL || 'http://localhost:3000', '/health': process.env.API_URL || 'http://localhost:3000' } },
}));
