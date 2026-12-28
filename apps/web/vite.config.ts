import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, runnerImport, type Plugin } from 'vite';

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

/** Writes the public pages into the HTML, so they can be read without JavaScript. Netlify serves privacy.html at /privacy. */
function plainPages(): Plugin {
  return {
    name: 'plain-pages', apply: 'build',
    generateBundle: { order: 'post', async handler(_options, bundle) {
      const { pages } = (await runnerImport<typeof import('./src/prerender.tsx')>('./src/prerender.tsx')).module;
      const index = bundle['index.html']; const empty = '<div id="root"></div>';
      if (index?.type !== 'asset' || !String(index.source).includes(empty)) throw new Error('index.html has no empty root to fill.');
      // Browsers that know "blocking" wait for the script, so people don't see the plain page flash by.
      const html = String(index.source).replace('<script type="module"', '<script type="module" blocking="render"');
      for (const [name, page] of Object.entries(pages)) {
        // The two comments stop Cloudflare from replacing email addresses with "[email protected]".
        const source = html.replace(empty, () => `<div id="root"><!--email_off-->${page}<!--/email_off--></div>`);
        if (name === 'index') index.source = source; else this.emitFile({ type: 'asset', fileName: `${name}.html`, source });
      }
    } },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const api = env.VITE_API_URL || 'http://localhost:8787';
  if (command === 'build' && !env.VITE_LOCAL_BUILD && (!api.startsWith('https://') || !env.VITE_KEY_PIN)) throw new Error('VITE_API_URL (https) and VITE_KEY_PIN are required. For a local test build set VITE_LOCAL_BUILD=1.');
  return {
    plugins: [react(), plainPages(), securityHeaders(new URL(api).origin)],
    build: { target: 'es2022', sourcemap: false, modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
    server: { port: 5173, strictPort: true }, preview: { port: 5173, strictPort: true },
  };
});
