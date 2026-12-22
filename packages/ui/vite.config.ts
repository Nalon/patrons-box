import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import type { ClientRequest, IncomingMessage } from 'node:http';

const API_TARGET = 'http://127.0.0.1:8787';
const DEV_ORIGIN = 'http://127.0.0.1:5173';
const PREVIEW_ORIGIN = 'http://127.0.0.1:4173';

/**
 * Rewrite Origin so server CSRF (`fromApp`) accepts Vite-proxied mutations.
 * Also rewrite module-page CSP hosts from :8787 → the Vite origin so `/m` iframes
 * can load their scripts/styles when proxied during `dev:ui` / `preview`.
 */
function withDevProxy(proxy: ProxyOptions, publicOrigin: string): ProxyOptions {
  return {
    ...proxy,
    configure(proxyServer) {
      proxyServer.on('proxyReq', (proxyReq: ClientRequest) => {
        proxyReq.setHeader('origin', API_TARGET);
      });
      proxyServer.on('proxyReqWs', (proxyReq: ClientRequest) => {
        proxyReq.setHeader('origin', API_TARGET);
      });
      proxyServer.on('proxyRes', (proxyRes: IncomingMessage) => {
        const csp = proxyRes.headers['content-security-policy'];
        if (!csp) return;
        const rewritten = String(csp).split(API_TARGET).join(publicOrigin);
        proxyRes.headers['content-security-policy'] = rewritten;
      });
    },
  };
}

function proxies(publicOrigin: string) {
  const httpProxy = withDevProxy({ target: API_TARGET, changeOrigin: true }, publicOrigin);
  const wsProxy = withDevProxy({ target: API_TARGET, ws: true, changeOrigin: true }, publicOrigin);
  return {
    '/api': httpProxy,
    '/ws': wsProxy,
    '/m': httpProxy,
    '/sdk': httpProxy,
    '/broadcast': httpProxy,
    '/static': httpProxy,
    '/hero': httpProxy,
    '/events': httpProxy,
  };
}

export default defineConfig({
  base: '/app/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../server/public/app'),
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: proxies(DEV_ORIGIN),
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    proxy: proxies(PREVIEW_ORIGIN),
  },
});
