import { describe, expect, it } from 'vitest';
import { faviconRequestSize, faviconUrl, markFaviconFailed } from '@/core/platform/favicon';

/** `globalThis` in the DOM lib has no `chrome` member; tests install one. */
type ChromeHost = { chrome?: unknown };

/** Installs a minimal `chrome` surface whose `getURL` resolves against `base`. */
function installRuntime(base: string): void {
  const root = base.replace(/\/$/, '');
  const host = globalThis as ChromeHost;
  host.chrome = {
    runtime: { getURL: (target: string) => `${root}/${target.replace(/^\//, '')}` },
    storage: {},
  };
}

const CHROME_BASE = 'chrome-extension://abcdefghijklmnop/';
const FIREFOX_BASE = 'moz-extension://11111111-2222-3333-4444-555555555555/';

describe('faviconRequestSize', () => {
  it('snaps to the buckets Chrome actually caches', () => {
    // A 24px card at 2x needs 48 device pixels: 48 is not a bucket, so Chrome
    // would answer with 32; asking for 64 is what keeps the icon crisp.
    expect(faviconRequestSize(24, 2)).toBe(64);
    expect(faviconRequestSize(20, 2)).toBe(64);
    expect(faviconRequestSize(18, 2)).toBe(64);
    expect(faviconRequestSize(24, 1)).toBe(32);
    expect(faviconRequestSize(16, 1)).toBe(16);
    expect(faviconRequestSize(16, 2)).toBe(32);
  });

  it('caps at the largest bucket on very dense screens', () => {
    expect(faviconRequestSize(24, 3)).toBe(64);
    expect(faviconRequestSize(64, 2)).toBe(64);
  });

  it('falls back to a 2x assumption for an invalid ratio', () => {
    expect(faviconRequestSize(24)).toBe(64);
    expect(faviconRequestSize(24, Number.NaN)).toBe(64);
    expect(faviconRequestSize(24, 0)).toBe(64);
  });
});

describe('faviconUrl in Chrome', () => {
  it('resolves through the local _favicon endpoint with the page url and size', () => {
    installRuntime(CHROME_BASE);
    const url = new URL(faviconUrl('https://example.com/article') as string);

    // `chrome-extension:` is not a special scheme, so `origin` is opaque ("null");
    // the host and path are what identify the endpoint.
    expect(url.protocol).toBe('chrome-extension:');
    expect(url.hostname).toBe('abcdefghijklmnop');
    expect(url.pathname).toBe('/_favicon/');
    expect(url.searchParams.get('pageUrl')).toBe('https://example.com/article');
    expect(url.searchParams.get('size')).toBe('32');
    expect(new URL(faviconUrl('https://example.com/article', 64) as string).searchParams.get('size')).toBe('64');
  });

  it('returns null without an extension runtime', () => {
    expect(faviconUrl('https://example.com/article')).toBeNull();
  });
});

describe('faviconUrl in Firefox', () => {
  it("asks the bookmark's own host for favicon.ico", () => {
    installRuntime(FIREFOX_BASE);

    expect(faviconUrl('https://example.com/article')).toBe('https://example.com/favicon.ico');
    expect(faviconUrl('https://sub.example.org:8443/deep/path?q=1', 128)).toBe('https://sub.example.org/favicon.ico');
  });

  it('upgrades insecure pages so the request is not blocked as mixed content', () => {
    installRuntime(FIREFOX_BASE);

    expect(faviconUrl('http://legacy.example.net/page')).toBe('https://legacy.example.net/favicon.ico');
  });

  it('leaves bookmarks without a host to the letter tile', () => {
    installRuntime(FIREFOX_BASE);

    expect(faviconUrl('chrome://bookmarks/')).toBeNull();
    expect(faviconUrl('about:preferences')).toBeNull();
    expect(faviconUrl('file:///Users/me/notes.txt')).toBeNull();
    expect(faviconUrl('')).toBeNull();
  });

  it('stops asking a host that already failed', () => {
    installRuntime(FIREFOX_BASE);

    expect(faviconUrl('https://missing.example.dev/page')).toBe('https://missing.example.dev/favicon.ico');
    markFaviconFailed('https://missing.example.dev/page');
    expect(faviconUrl('https://missing.example.dev/page')).toBeNull();
    expect(faviconUrl('https://healthy.example.dev/page')).toBe('https://healthy.example.dev/favicon.ico');
  });

  it('does not remember failures outside the Firefox build', () => {
    installRuntime(CHROME_BASE);

    markFaviconFailed('https://ignored.example.com/page');
    expect(faviconUrl('https://ignored.example.com/page')).toContain('/_favicon/');
  });
});
