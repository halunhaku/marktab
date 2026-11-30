import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

/**
 * MarkTab 3 build.
 *
 * Three entries are emitted:
 *  - `newtab.html`  — the override page for every new tab;
 *  - `popup.html`   — the toolbar action popup;
 *  - `background.js`— the MV3 service worker (module, never hashed).
 *
 * `MARKTAB_TARGET=firefox` switches the output to `dist/firefox` with an ES
 * target Firefox 112 understands; `scripts/build-firefox.mjs` then replaces the
 * copied `manifest.json` with the Firefox variant. Everything else (entries,
 * hashing, CSS modules) is identical, so both builds share one source tree.
 *
 * MV3 forbids inline and remote scripts, so Vite's module-preload polyfill (an
 * inline script) is disabled and no asset is inlined.
 */
const firefox = process.env.MARKTAB_TARGET === 'firefox';

export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
  css: {
    modules: {
      localsConvention: 'camelCaseOnly',
      generateScopedName: '[name]__[local]__[hash:base64:5]',
    },
  },
  build: {
    outDir: firefox ? 'dist/firefox' : 'dist/extension',
    emptyOutDir: true,
    target: firefox ? 'firefox112' : 'chrome114',
    cssCodeSplit: true,
    cssMinify: 'lightningcss',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: {
        newtab: resolve(import.meta.dirname, 'newtab.html'),
        popup: resolve(import.meta.dirname, 'popup.html'),
        background: resolve(import.meta.dirname, 'src/entries/background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        /**
         * The pinyin table (~21 KB) is only reachable from the search index, which
         * only the new tab page builds. Left to Rollup's default sharing, the
         * table lands in the chunk `popup.html` also preloads — a toolbar popup
         * that opens in a few hundred milliseconds would pay for a search it never
         * runs. Pinning it to its own chunk keeps the popup's cold start flat.
         */
        manualChunks: (id) => (id.includes('/core/util/pinyin') ? 'pinyin' : undefined),
      },
    },
  },
});
