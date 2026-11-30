import { readFile, access, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

/**
 * Rules both release validators share.
 *
 * `scripts/validate-release.mjs` gates the Chrome build and
 * `scripts/validate-firefox.mjs` gates the locally loadable Firefox build. They
 * differ in manifest shape and permission set; everything that comes from the
 * privacy promise or the performance budget is identical and lives here, so the
 * Firefox package can never quietly ship a forbidden pattern the Chrome package
 * would reject.
 */

export const REQUIRED_RUNTIME_FILES = [
  'manifest.json',
  'newtab.html',
  'popup.html',
  'background.js',
  'theme-boot.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
];

/**
 * Exactly four, and `search` is deliberately absent (ADR-027).
 *
 * The permission used to be declared for the palette's web-search row, but that
 * row never called `chrome.search.query`: it builds a search URL and navigates.
 * A declared permission the code does not use is a claim the privacy policy
 * cannot back, and Chrome shows it to every user on install.
 */
export const ALLOWED_PERMISSIONS = ['activeTab', 'bookmarks', 'favicon', 'storage'];
export const REQUIRED_ICON_SIZES = ['16', '32', '48', '128'];

/** Budgets: a new tab page must stay small, and every byte is a cold start. */
export const BUDGETS = {
  javascript: 420 * 1024,
  css: 130 * 1024,
  total: 1.2 * 1024 * 1024,
};

/** Strings that would contradict the privacy policy if they shipped. */
export const FORBIDDEN_SCRIPT_PATTERNS = [
  { pattern: /\beval\s*\(/, message: 'uses eval(); MV3 forbids remote/dynamic code.' },
  { pattern: /new\s+Function\s*\(/, message: 'uses new Function().' },
  { pattern: /document\.write\s*\(/, message: 'uses document.write().' },
  { pattern: /XMLHttpRequest/, message: 'uses XMLHttpRequest; MarkTab makes no network requests of its own.' },
  { pattern: /\bfetch\s*\(/, message: 'calls fetch(); MarkTab must never contact a server.' },
  { pattern: /google-analytics|googletagmanager|sentry|mixpanel|posthog|amplitude/i, message: 'contains analytics/telemetry code.' },
  { pattern: /sourceMappingURL/, message: 'references a source map; production builds ship without maps.' },
];

/** HTML rules every shipped page must satisfy, in either browser. */
export const HTML_RULES = [
  { pattern: /<script\b(?![^>]*\bsrc=)[^>]*>/i, message: 'contains an inline script block.' },
  { pattern: /<script\b[^>]*\bsrc=["']https?:\/\//i, message: 'loads a remote script.' },
  { pattern: /\son[a-z]+\s*=/i, message: 'contains an inline event handler.' },
  { pattern: /javascript:/i, message: 'contains a javascript: URL.' },
  { pattern: /<link\b[^>]*\bhref=["']https?:\/\//i, message: 'loads a remote stylesheet.' },
];

export async function exists(target) {
  try {
    await access(target, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function readText(target) {
  return readFile(target, 'utf8');
}

export async function readJson(target) {
  return JSON.parse(await readText(target));
}

export async function walk(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walk(path.join(dir, entry.name), relative)));
    else files.push(relative);
  }
  return files;
}
