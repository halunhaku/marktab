import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The store capture must seed the state the app actually reads.
 *
 * `scripts/capture-store-assets.mjs` writes a fake library into a fresh profile
 * and then screenshots it. When the pin list moved to its own synced key
 * (ADR-028) the script kept writing pins into the old local blob: every capture
 * still "passed", and the screenshots silently showed an empty Pinned row. These
 * tests tie the script's keys to the ones the app declares, so that mismatch
 * fails here instead of shipping a wrong store listing.
 */

const root = fileURLToPath(new URL('..', import.meta.url));

test('the capture seeds the pins where the app reads them', async () => {
  const script = await readFile(path.join(root, 'scripts', 'capture-store-assets.mjs'), 'utf8');
  const types = await readFile(path.join(root, 'src', 'core', 'settings', 'types.ts'), 'utf8');

  const settingsKey = /export const SETTINGS_KEY = '([^']+)'/.exec(types)?.[1];
  const pinsKey = /export const PINS_KEY = '([^']+)'/.exec(types)?.[1];
  const mirrorKey = /export const PINS_MIRROR_KEY = '([^']+)'/.exec(types)?.[1];
  const dataKey = /export const DATA_KEY = '([^']+)'/.exec(types)?.[1];
  assert.ok(settingsKey && pinsKey && mirrorKey && dataKey, 'settings/types.ts must declare every key');

  assert.match(script, new RegExp(`const PINS_KEY = '${pinsKey}'`));
  assert.match(script, new RegExp(`const PINS_MIRROR_KEY = '${mirrorKey}'`));
  assert.match(script, new RegExp(`const DATA_KEY = '${dataKey}'`));
  assert.match(script, new RegExp(`const SETTINGS_KEY = '${settingsKey}'`));
});

test('the capture writes pins into the synced key, not the local blob', async () => {
  const script = await readFile(path.join(root, 'scripts', 'capture-store-assets.mjs'), 'utf8');

  // Seeding `pins` inside the `dataKey` payload is exactly the regression: the app
  // reads that field only as a pre-ADR-028 fallback.
  assert.doesNotMatch(
    script,
    /\[dataKey\]:\s*\{[^}]*pins:\s*pins\.map/s,
    'capture-store-assets.mjs seeds pins into marktab:data:v3; seeds them into PINS_KEY instead',
  );
  assert.match(script, /\[pinsKey\]: snapshot/, 'the capture must write the pin snapshot to the synced key');
  assert.match(script, /\[pinsMirrorKey\]: snapshot/, 'the capture must write the device-local pin mirror');
});
