import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { toFirefoxManifest } from './firefox-manifest.mjs';

/**
 * Builds the loadable Firefox package into `dist/firefox`.
 *
 * Vite does the work (with `MARKTAB_TARGET=firefox`, which selects the
 * `dist/firefox` output directory and the `firefox112` ES target), then the
 * manifest Vite copied from `public/` is replaced by its Firefox variant. The
 * Chrome build in `dist/extension` and everything the store release uses are
 * untouched.
 */

const root = process.cwd();
const require = createRequire(import.meta.url);
// Vite's exports map hides `./bin/vite.js`; the package manifest exposes the path.
const viteManifestPath = require.resolve('vite/package.json');
const viteBin = path.join(path.dirname(viteManifestPath), JSON.parse(await readFile(viteManifestPath, 'utf8')).bin.vite);

function runVite() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [viteBin, 'build'], {
      cwd: root,
      env: { ...process.env, MARKTAB_TARGET: 'firefox' },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`vite build exited with ${code}`));
    });
  });
}

await runVite();

const chromeManifest = JSON.parse(await readFile(path.join(root, 'public', 'manifest.json'), 'utf8'));
const manifestPath = path.join(root, 'dist', 'firefox', 'manifest.json');
await writeFile(manifestPath, `${JSON.stringify(toFirefoxManifest(chromeManifest), null, 2)}\n`);

console.log(`Firefox build ready: ${path.relative(root, path.dirname(manifestPath))}/`);
console.log(`Load it from about:debugging#/runtime/this-firefox → ${path.relative(root, manifestPath)}`);
