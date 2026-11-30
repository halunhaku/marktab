import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FIREFOX_GECKO_ID,
  FIREFOX_MIN_VERSION,
  FIREFOX_PERMISSIONS,
  toFirefoxManifest,
} from './firefox-manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const readChromeManifest = async () =>
  JSON.parse(await readFile(path.join(root, 'public', 'manifest.json'), 'utf8'));

test('firefox manifest keeps every entry the chrome build declares', async () => {
  const chromeManifest = await readChromeManifest();
  const firefoxManifest = toFirefoxManifest(chromeManifest);

  assert.equal(firefoxManifest.manifest_version, 3);
  assert.equal(firefoxManifest.version, chromeManifest.version);
  assert.equal(firefoxManifest.default_locale, 'en');
  assert.equal(firefoxManifest.name, '__MSG_appName__');
  assert.equal(firefoxManifest.description, '__MSG_appDescription__');
  assert.deepEqual(firefoxManifest.chrome_url_overrides, { newtab: 'newtab.html' });
  assert.deepEqual(firefoxManifest.action, chromeManifest.action);
  assert.deepEqual(firefoxManifest.icons, chromeManifest.icons);
});

test('firefox manifest carries an event page instead of a service worker', async () => {
  const firefoxManifest = toFirefoxManifest(await readChromeManifest());

  assert.deepEqual(firefoxManifest.background, { scripts: ['background.js'], type: 'module' });
  assert.equal('service_worker' in firefoxManifest.background, false);
  assert.equal('minimum_chrome_version' in firefoxManifest, false);
  assert.deepEqual(firefoxManifest.browser_specific_settings, {
    gecko: { id: FIREFOX_GECKO_ID, strict_min_version: FIREFOX_MIN_VERSION },
  });
});

test('firefox manifest drops the chrome-only permissions', async () => {
  const chromeManifest = await readChromeManifest();
  const firefoxManifest = toFirefoxManifest(chromeManifest);

  assert.deepEqual(firefoxManifest.permissions, FIREFOX_PERMISSIONS);
  assert.ok(firefoxManifest.permissions.includes('bookmarks'));
  assert.ok(!firefoxManifest.permissions.includes('favicon'));
  assert.ok(chromeManifest.permissions.includes('favicon'), 'the source manifest must stay unchanged');
  // `search` is gone from both manifests (ADR-027): no build calls chrome.search,
  // and a declared-but-unused permission is a claim the listing cannot back.
  assert.ok(!firefoxManifest.permissions.includes('search'));
  assert.ok(!chromeManifest.permissions.includes('search'), 'chrome manifest must not re-declare search');
});

test('transform refuses a manifest whose background entry it cannot mirror', () => {
  assert.throws(
    () => toFirefoxManifest({ background: { scripts: ['background.js'] }, chrome_url_overrides: { newtab: 'newtab.html' } }),
    /background\.service_worker/,
  );
});

test('transform refuses a manifest without the new tab override', () => {
  assert.throws(
    () => toFirefoxManifest({ background: { service_worker: 'background.js', type: 'module' } }),
    /newtab\.html/,
  );
});
