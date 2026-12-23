import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd()), ...process.env };
  return {
    root, envDir: fileURLToPath(new URL('..', import.meta.url)), base: './',
    plugins: [react(), {
      name: 'rebu-compras-offline-shell', apply: 'build',
      transformIndexHtml() { return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; img-src 'self' https: data: blob:; media-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'" }, injectTo: 'head-prepend' }]; },
      writeBundle(_options, bundle) {
        const assets = Object.keys(bundle).filter((name) => name.startsWith('assets/'));
        const worker = readFileSync(`${root}/public/sw.js`, 'utf8');
        const hash = createHash('sha256').update(assets.join('|')).update(worker).digest('hex').slice(0, 12);
        const source = worker.replace("'rebu-compras-shell-v1'", JSON.stringify(`rebu-compras-shell-${hash}`)).replace("['./', './manifest.webmanifest', './icon-192.png', './icon-512.png']", JSON.stringify(['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', ...assets.map((name) => `./${name}`)]));
        writeFileSync(`${root}/dist/sw.js`, source);
      },
    }],
    css: { postcss: { plugins: [] } },
    server: { host: '127.0.0.1', port: 5177, strictPort: true }, preview: { host: '127.0.0.1', port: 4177, strictPort: true },
    build: { outDir: 'dist', target: 'es2020' },
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || ''), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || '') },
  };
});
