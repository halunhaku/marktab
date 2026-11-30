/**
 * Derives the Firefox manifest from the one hand-maintained Chrome manifest.
 *
 * `public/manifest.json` stays the single source of truth. Firefox differs in
 * exactly three places, and each has a reason rather than a preference:
 *
 *  1. No `background.service_worker` (bug 1573659, still open). Firefox MV3 uses
 *     an event page declared as `background.scripts`, loaded as a module from
 *     Firefox 112 — which is therefore the minimum this build supports.
 *  2. No `favicon` permission. Firefox has none; the icons are fetched from the
 *     bookmark's own host (`src/core/platform/favicon.ts`). `search` is absent
 *     from both manifests: neither build calls `chrome.search` (ADR-027).
 *  3. `browser_specific_settings.gecko` with a fixed add-on id, required for
 *     `storage.sync` to work in a temporarily loaded (unsigned) add-on.
 */

export const FIREFOX_GECKO_ID = 'marktab@marktab.app';
export const FIREFOX_MIN_VERSION = '112.0';
export const FIREFOX_PERMISSIONS = ['bookmarks', 'activeTab', 'storage'];

/**
 * @param {Record<string, unknown>} chromeManifest parsed `public/manifest.json`
 * @returns {Record<string, unknown>} the same manifest as Firefox accepts it
 */
export function toFirefoxManifest(chromeManifest) {
  const { minimum_chrome_version: _chromeOnly, background, ...rest } = chromeManifest;

  // Fail loudly instead of deriving from a manifest shape this transform no
  // longer understands: the Firefox build must keep mirroring the real entries.
  if (background?.service_worker !== 'background.js' || background?.type !== 'module') {
    throw new Error(
      'public/manifest.json must declare background.service_worker "background.js" as a module; update scripts/firefox-manifest.mjs.',
    );
  }
  if (rest.chrome_url_overrides?.newtab !== 'newtab.html') {
    throw new Error(
      'public/manifest.json must override the new tab page with newtab.html; update scripts/firefox-manifest.mjs.',
    );
  }

  return {
    ...rest,
    permissions: [...FIREFOX_PERMISSIONS],
    background: { scripts: ['background.js'], type: 'module' },
    browser_specific_settings: {
      gecko: { id: FIREFOX_GECKO_ID, strict_min_version: FIREFOX_MIN_VERSION },
    },
  };
}
