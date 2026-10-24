import path from 'node:path';
import {
  BUDGETS,
  FORBIDDEN_SCRIPT_PATTERNS,
  HTML_RULES,
  REQUIRED_ICON_SIZES,
  REQUIRED_RUNTIME_FILES,
  exists,
  readJson,
  readText,
  walk,
} from './extension-rules.mjs';
import { FIREFOX_MIN_VERSION, FIREFOX_PERMISSIONS } from './firefox-manifest.mjs';
import { stat } from 'node:fs/promises';

/**
 * Validation for the locally loadable Firefox build.
 *
 * Runs against the *built* extension in `dist/firefox` (run
 * `npm run build:firefox` first). It enforces what makes the package loadable in
 * Firefox — an event page instead of a service worker, a gecko id, the Firefox
 * minimum version — plus the same privacy and payload rules the Chrome gate
 * applies. It is deliberately not part of `npm run release:check`: the Chrome
 * store release must not depend on the Firefox build.
 */

const root = process.cwd();
const extensionDir = path.join(root, 'dist', 'firefox');

const errors = [];

if (!(await exists(extensionDir))) {
  console.error('Firefox validation failed:');
  console.error('- dist/firefox is missing. Run `npm run build:firefox` before validating.');
  process.exit(1);
}

const files = await walk(extensionDir);
const fileSet = new Set(files);

for (const required of REQUIRED_RUNTIME_FILES) {
  if (!fileSet.has(required)) errors.push(`Missing runtime file in dist/firefox: ${required}`);
}

for (const file of files) {
  if (file.endsWith('.map')) errors.push(`Source map shipped: ${file}`);
  if (file.endsWith('.ts') || file.endsWith('.tsx')) errors.push(`TypeScript source shipped: ${file}`);
  if (file.endsWith('.md')) errors.push(`Documentation shipped in the extension bundle: ${file}`);
}

const manifest = await readJson(path.join(extensionDir, 'manifest.json')).catch((error) => {
  errors.push(`manifest.json is not valid JSON: ${error.message}`);
  return null;
});

const pkg = await readJson(path.join(root, 'package.json'));
const sourceManifest = await readJson(path.join(root, 'public', 'manifest.json'));

if (manifest) {
  if (manifest.manifest_version !== 3) errors.push('manifest_version must be 3.');
  if (manifest.version !== pkg.version) {
    errors.push(`manifest version (${manifest.version}) must match package version (${pkg.version}).`);
  }
  if (sourceManifest.version !== pkg.version) {
    errors.push(
      `public/manifest.json version (${sourceManifest.version}) must match package version (${pkg.version}); the Firefox manifest is derived from it.`,
    );
  }

  const permissions = [...(manifest.permissions ?? [])].sort();
  const expected = [...FIREFOX_PERMISSIONS].sort();
  if (permissions.length !== expected.length || permissions.some((value, index) => value !== expected[index])) {
    errors.push(`Firefox permissions must be exactly [${expected.join(', ')}]; found [${permissions.join(', ') || 'none'}].`);
  }
  if ((manifest.host_permissions ?? []).length > 0) {
    errors.push('host_permissions must stay empty: MarkTab reads no page content.');
  }
  if ((manifest.optional_permissions ?? []).length > 0) {
    errors.push('optional_permissions must stay empty.');
  }
  if ((manifest.content_scripts ?? []).length > 0) {
    errors.push('MarkTab must not inject content scripts.');
  }

  if ('minimum_chrome_version' in manifest) {
    errors.push('minimum_chrome_version is Chrome-only and must not ship in the Firefox manifest.');
  }
  if ('service_worker' in (manifest.background ?? {})) {
    errors.push('background.service_worker is unsupported by Firefox (bug 1573659); use background.scripts.');
  }
  const scripts = manifest.background?.scripts;
  if (!Array.isArray(scripts) || scripts.length !== 1 || scripts[0] !== 'background.js') {
    errors.push(`background.scripts must be ["background.js"]; found ${JSON.stringify(scripts)}.`);
  }
  if (manifest.background?.type !== 'module') {
    errors.push('background.type must be module.');
  }

  const gecko = manifest.browser_specific_settings?.gecko;
  if (typeof gecko?.id !== 'string' || !gecko.id.includes('@')) {
    errors.push('browser_specific_settings.gecko.id must be set; storage.sync needs a stable add-on id.');
  }
  if (gecko?.strict_min_version !== FIREFOX_MIN_VERSION) {
    errors.push(
      `browser_specific_settings.gecko.strict_min_version must be ${FIREFOX_MIN_VERSION} (module background scripts); found ${gecko?.strict_min_version}.`,
    );
  }

  if (manifest.chrome_url_overrides?.newtab !== 'newtab.html') {
    errors.push('chrome_url_overrides.newtab must be newtab.html.');
  }
  if (manifest.action?.default_popup !== 'popup.html') {
    errors.push('action.default_popup must be popup.html.');
  }
  if (manifest.default_locale !== 'en') {
    errors.push('default_locale must be en when localized __MSG_...__ fields are used.');
  }
  if (manifest.name !== '__MSG_appName__' || manifest.description !== '__MSG_appDescription__') {
    errors.push('name and description must use the localized __MSG_...__ placeholders.');
  }

  for (const size of REQUIRED_ICON_SIZES) {
    const iconPath = manifest.icons?.[size];
    if (!iconPath) errors.push(`Missing manifest icon size ${size}.`);
    else if (!fileSet.has(iconPath)) errors.push(`Manifest icon missing from build: ${iconPath}`);
  }
}

for (const localeFile of ['_locales/en/messages.json', '_locales/zh_CN/messages.json']) {
  try {
    const messages = await readJson(path.join(extensionDir, localeFile));
    for (const key of ['appName', 'appDescription']) {
      if (!messages[key]?.message) errors.push(`${localeFile} is missing message key: ${key}`);
    }
  } catch (error) {
    errors.push(`${localeFile} is not valid JSON: ${error.message}`);
  }
}

/* ---- HTML ------------------------------------------------------------- */

for (const file of files.filter((name) => name.endsWith('.html'))) {
  const html = await readText(path.join(extensionDir, file));
  for (const { pattern, message } of HTML_RULES) {
    if (pattern.test(html)) errors.push(`${file} ${message}`);
  }
  if (!/\btype=["']module["']/.test(html)) errors.push(`${file} does not load its bundle as a module.`);
}

/* ---- JS/CSS ----------------------------------------------------------- */

let jsBytes = 0;
let cssBytes = 0;

for (const file of files) {
  const target = path.join(extensionDir, file);
  const info = await stat(target);
  if (file.endsWith('.js')) jsBytes += info.size;
  if (file.endsWith('.css')) cssBytes += info.size;
  if (!file.endsWith('.js')) continue;
  const source = await readText(target);
  for (const { pattern, message } of FORBIDDEN_SCRIPT_PATTERNS) {
    if (pattern.test(source)) errors.push(`dist/firefox/${file} ${message}`);
  }
}

const totalBytes = (
  await Promise.all(files.map(async (file) => (await stat(path.join(extensionDir, file))).size))
).reduce((sum, size) => sum + size, 0);

if (jsBytes > BUDGETS.javascript) {
  errors.push(`JavaScript budget exceeded: ${kb(jsBytes)} > ${kb(BUDGETS.javascript)}.`);
}
if (cssBytes > BUDGETS.css) {
  errors.push(`CSS budget exceeded: ${kb(cssBytes)} > ${kb(BUDGETS.css)}.`);
}
if (totalBytes > BUDGETS.total) {
  errors.push(`Total payload budget exceeded: ${kb(totalBytes)} > ${kb(BUDGETS.total)}.`);
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

if (errors.length) {
  console.error('Firefox validation failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Firefox validation passed.');
console.log(`Firefox payload: ${kb(totalBytes)} total (js ${kb(jsBytes)}, css ${kb(cssBytes)}) across ${files.length} files.`);
