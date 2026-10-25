import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { extractReleaseNotes } from './release-notes.mjs';

const execFileAsync = promisify(execFile);
const scriptPath = fileURLToPath(new URL('./release-notes.mjs', import.meta.url));

const LOG = `# Release Log

## v1.0.0

- Date: 2026-01-01
- Notes:
  - First entry.

## v2.0.0 — a title

- Date: 2026-02-02
- Status: released.
- Notes:
  - Second entry.
    - Nested detail.

## v3.0.0

- Date: 2026-03-03
`;

test('extracts the section body for the requested tag and stops at the next heading', () => {
  assert.equal(
    extractReleaseNotes({ markdown: LOG, tag: 'v1.0.0' }),
    '- Date: 2026-01-01\n- Notes:\n  - First entry.'
  );
});

test('accepts a heading that carries a title after the version', () => {
  assert.equal(
    extractReleaseNotes({ markdown: LOG, tag: 'v2.0.0' }),
    '- Date: 2026-02-02\n- Status: released.\n- Notes:\n  - Second entry.\n    - Nested detail.'
  );
});

test('returns the last section when nothing follows it', () => {
  assert.equal(extractReleaseNotes({ markdown: LOG, tag: 'v3.0.0' }), '- Date: 2026-03-03');
});

test('rejects a tag that is not vX.Y.Z', () => {
  assert.throws(() => extractReleaseNotes({ markdown: LOG, tag: '3.0.0' }), /vX\.Y\.Z/);
  assert.throws(() => extractReleaseNotes({ markdown: LOG, tag: undefined }), /vX\.Y\.Z/);
});

test('rejects a missing or empty section', () => {
  assert.throws(() => extractReleaseNotes({ markdown: LOG, tag: 'v9.9.9' }), /no "## v9\.9\.9" section/);
  assert.throws(
    () => extractReleaseNotes({ markdown: '## v1.0.0\n\n## v1.0.1\n- x', tag: 'v1.0.0' }),
    /is empty/
  );
  // A shortened tag is rejected before any heading lookup happens.
  assert.throws(() => extractReleaseNotes({ markdown: LOG, tag: 'v1.0' }), /vX\.Y\.Z/);
});

test('CLI writes the notes to the given file', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'marktab-release-notes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await writeFile(path.join(root, 'docs', 'release-log.md'), LOG);
  const outFile = path.join(root, 'notes.md');

  const { stdout } = await execFileAsync(process.execPath, [scriptPath, 'v1.0.0', outFile], {
    cwd: root
  });
  assert.match(stdout, /Wrote \d+ characters of release notes/);
  assert.equal(await readFile(outFile, 'utf8'), '- Date: 2026-01-01\n- Notes:\n  - First entry.\n');
});

test('CLI fails with a clear message when the tag has no section', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'marktab-release-notes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await writeFile(path.join(root, 'docs', 'release-log.md'), LOG);

  await assert.rejects(
    execFileAsync(process.execPath, [scriptPath, 'v9.9.9'], { cwd: root }),
    error => error.code === 1 && /no "## v9\.9\.9" section/.test(error.stderr)
  );
});
