import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Security headers for Netlify, written to dist/_headers. The page may talk to our own api and nothing else. */
function securityHeaders(api: string): Plugin {
  const headers = {
    'Content-Security-Policy': ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", `connect-src ${api}`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'", "trusted-types 'none'", 'upgrade-insecure-requests'].join('; '),
    'Strict-Transport-Security': 'max-age=63072000', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const file = ['/*', ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`), '', '/assets/*', '  Cache-Control: public, max-age=31536000, immutable', ''].join('\n');
  return {
    name: 'security-headers',
    generateBundle() { this.emitFile({ type: 'asset', fileName: '_headers', source: file }); },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        for (const [k, v] of Object.entries(headers)) if (k !== 'Strict-Transport-Security') res.setHeader(k, v.replace('; upgrade-insecure-requests', ''));
        next();
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const api = env.VITE_API_URL || 'http://localhost:8787';
  if (command === 'build' && !env.VITE_LOCAL_BUILD && (!api.startsWith('https://') || !env.VITE_KEY_PIN)) throw new Error('VITE_API_URL (https) and VITE_KEY_PIN are required. For a local test build set VITE_LOCAL_BUILD=1.');
  return {
    plugins: [react(), securityHeaders(new URL(api).origin)],
    build: { target: 'es2022', sourcemap: false, modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
    server: { port: 5173, strictPort: true }, preview: { port: 5173, strictPort: true },
  };
});
