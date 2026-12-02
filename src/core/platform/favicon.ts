import { isFirefoxRuntime, runtimeUrl } from './chrome';

const FAVICON_SIZE = 32;

/** The only buckets Chrome's local `/_favicon/` resolver actually serves. */
export const CHROME_FAVICON_SIZES = [16, 32, 64] as const;

/**
 * Smallest cached bucket that covers `cssSize` at `dpr` device pixels.
 *
 * Asking for an in-between size such as 48 silently yields a 32x32 image from
 * Chrome; a 24px tile on a 2x display then stretches those 32 pixels to 48 and
 * looks soft. Requesting the next bucket (64) gives the browser a sharper
 * source to downscale instead. The caller reads `devicePixelRatio` — core
 * stays UI-free — and this function only does pure arithmetic.
 */
export function faviconRequestSize(cssSize: number, dpr = 2): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 2;
  const target = Math.max(1, cssSize) * ratio;
  return CHROME_FAVICON_SIZES.find((bucket) => bucket >= target) ?? 64;
}

/**
 * Site icons, per browser.
 *
 * Chrome resolves icons from its own local cache through the `favicon`
 * permission's `/_favicon/` endpoint, so the request never leaves the browser.
 * Firefox has neither the permission nor the endpoint: the extension page asks
 * the bookmark's own host for `https://<host>/favicon.ico`, which is the one
 * deliberate network request the Firefox build makes. Either way the caller
 * falls back to `fallbackGlyph()` when no icon can be resolved.
 */

/** Hosts that already failed in this page's lifetime; retrying cannot help. */
const failedHosts = new Set<string>();

/** Chrome: `/_favicon/` resolved from the browser's local cache. */
function chromeFaviconUrl(pageUrl: string, size: number): string | null {
  const base = runtimeUrl('/_favicon/');
  if (!base) return null;
  try {
    const url = new URL(base);
    url.searchParams.set('pageUrl', pageUrl);
    url.searchParams.set('size', String(size));
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Firefox: the site's own `/favicon.ico`.
 *
 * Only `http(s)` bookmarks have a host to ask; `http:` pages are upgraded to
 * `https:` because Firefox's MV3 default CSP upgrades insecure requests anyway.
 * The `size` hint is dropped — the `<img>` scales whatever the server returns.
 */
function firefoxFaviconUrl(pageUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!parsed.hostname || failedHosts.has(parsed.hostname)) return null;
  return `https://${parsed.hostname}/favicon.ico`;
}

export function faviconUrl(pageUrl: string, size: number = FAVICON_SIZE): string | null {
  if (!pageUrl) return null;
  if (isFirefoxRuntime()) return firefoxFaviconUrl(pageUrl);
  return chromeFaviconUrl(pageUrl, size);
}

/**
 * Remembers that a host has no icon, for the rest of this page's lifetime.
 *
 * A new tab page is created fresh per tab, so this only stops the visible rows
 * from re-requesting a missing `/favicon.ico` on every re-render. Cross-tab
 * caching is left to the browser's HTTP cache on purpose: persisting site
 * addresses would put browsing data into extension storage for no real win.
 */
export function markFaviconFailed(pageUrl: string): void {
  if (!isFirefoxRuntime() || !pageUrl) return;
  try {
    const { hostname } = new URL(pageUrl);
    if (hostname) failedHosts.add(hostname);
  } catch {
    /* not a URL: nothing to remember */
  }
}

/** Single uppercased glyph used when no icon can be resolved. */
export function fallbackGlyph(title: string, url: string): string {
  const source = title.trim() || url;
  const stripped = source.replace(/^https?:\/\/(www\.)?/i, '');
  const char = [...stripped][0] ?? '?';
  return char.toUpperCase();
}

/** Deterministic hue in degrees for the fallback tile, derived from the host. */
export function glyphHue(url: string): number {
  let hash = 0;
  for (let i = 0; i < url.length; i += 1) {
    hash = (hash * 31 + url.charCodeAt(i)) % 360;
  }
  return hash;
}
