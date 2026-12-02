import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const workflowPath = fileURLToPath(new URL('../.github/workflows/release.yml', import.meta.url));
const storeWorkflowPath = fileURLToPath(new URL('../.github/workflows/publish-store.yml', import.meta.url));
const ciPath = fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url));
const chromeGuidePath = fileURLToPath(new URL('../CHROME_STORE_SUBMISSION.md', import.meta.url));
const packageJsonPath = fileURLToPath(new URL('../package.json', import.meta.url));
const readWorkflow = () => readFile(workflowPath, 'utf8');
const readStoreWorkflow = () => readFile(storeWorkflowPath, 'utf8');

function positionOf(source, token) {
  const position = source.indexOf(token);
  assert.notEqual(position, -1, `Expected workflow to contain: ${token}`);
  return position;
}

test('release workflow has intended triggers and controls', async () => {
  const workflow = await readWorkflow();
  assert.match(workflow, /^name: Release$/m);
  assert.match(workflow, /^on:\n  push:\n    tags:\n      - 'v\*'\n  workflow_dispatch:/m);
  assert.match(workflow, /^      tag:\n        description: .*vX\.Y\.Z.*\n        required: true\n        type: string$/m);
  assert.doesNotMatch(workflow, /publish_github_release_only|skip_chrome_web_store|resume_edge_upload_operation_id/);
  assert.doesNotMatch(workflow, /\bEdge\b|EDGE_/);
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /^permissions:\n  contents: write$/m);
  assert.match(workflow, /^concurrency:\n  group: release\n  queue: max\n  cancel-in-progress: false$/m);
  assert.match(workflow, /^jobs:\n  release:\n    runs-on: ubuntu-latest\n    timeout-minutes: 40$/m);
});

test('release workflow validates an exact tag and checks it out', async () => {
  const workflow = await readWorkflow();
  assert.match(workflow, /REQUESTED_TAG: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.tag \|\| github\.ref_name \}\}/);
  assert.match(workflow, /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
  assert.match(workflow, /ref: refs\/tags\/\$\{\{ steps\.release\.outputs\.tag \}\}/);
  assert.match(workflow, /node-version: 22/);
  assert.match(workflow, /run: npm ci/);
});

test('a tag builds, validates and packages both targets, then publishes the GitHub Release', async () => {
  const workflow = await readWorkflow();
  const tokens = [
    'node scripts/release-version.mjs "$TAG"',
    'npm test',
    'npm run build',
    'npm run validate',
    'npm run package',
    'npm run build:firefox',
    'npm run validate:firefox',
    'npm run package:firefox',
    'sha256sum "marktab-$VERSION.zip" "marktab-firefox-$VERSION.zip"',
    'node scripts/release-notes.mjs "$TAG" release-notes.md',
    'gh release create "$TAG" --verify-tag --draft',
    '"dist/marktab-$VERSION.zip"',
    '"dist/marktab-firefox-$VERSION.zip"',
    '"dist/SHA256SUMS"',
    'gh release edit "$TAG" --repo "$GITHUB_REPOSITORY" --draft=false',
  ];
  const positions = tokens.map((token) => positionOf(workflow, token));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

test('the tag workflow never reaches a store', async () => {
  const workflow = await readWorkflow();
  assert.doesNotMatch(workflow, /npm run cws:publish/);
  assert.doesNotMatch(workflow, /secrets\.CWS_/);
  assert.doesNotMatch(workflow, /cws-(api|auth|publish)\.mjs/);
  // The failure summary may name the store workflow; it must not run one.
  assert.match(workflow, /This workflow never contacts a store/);
});

test('a failed release keeps the draft unpublished and can be retried with the same tag', async () => {
  const workflow = await readWorkflow();
  assert.match(workflow, /Existing release for \$TAG is not a draft\./);
  assert.match(workflow, /draft remains unpublished/i);
  assert.match(workflow, /gh release view "\$TAG" --repo "\$GITHUB_REPOSITORY"/);
  assert.match(workflow, /timeout 60s gh release edit "\$TAG" --repo "\$GITHUB_REPOSITORY" --draft=false/);
  assert.match(workflow, /Unable to publish the GitHub Release after 3 attempts\./);
});

test('store submission follows a published release and still accepts a manual retry', async () => {
  const store = await readStoreWorkflow();
  assert.match(store, /^name: Publish to Chrome Web Store$/m);
  assert.match(store, /^on:\n  workflow_dispatch:/m);
  assert.match(store, /^  workflow_run:\n    workflows: \["Release"\]\n    types: \[completed\]$/m);
  assert.doesNotMatch(store, /^\s+push:/m);
  // A tag event only; a manual Release retry runs on the default branch.
  assert.match(store, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(store, /startsWith\(github\.event\.workflow_run\.head_branch, 'v'\)/);
  assert.doesNotMatch(store, /pull_request/);
  assert.match(store, /^permissions:\n  contents: read$/m);
  assert.match(store, /^concurrency:\n  group: chrome-web-store\n  queue: max\n  cancel-in-progress: false$/m);
  assert.match(store, /REQUESTED_TAG: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.tag \|\| github\.event\.workflow_run\.head_branch \}\}/);
  // workflow_run lands on the default branch unless the tag is checked out.
  assert.match(store, /ref: refs\/tags\/\$\{\{ steps\.release\.outputs\.tag \}\}/);
  assert.match(store, /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);

  // It verifies the tree, refuses an unpublished release, and downloads that release's zip.
  const verify = positionOf(store, 'node scripts/release-version.mjs "$TAG"');
  const draftCheck = positionOf(store, '--json isDraft --jq');
  const download = positionOf(store, 'gh release download "$TAG"');
  const submit = positionOf(store, 'npm run cws:publish -- "dist/marktab-$VERSION.zip"');
  assert.deepEqual([verify, draftCheck, download, submit], [verify, draftCheck, download, submit].sort((a, b) => a - b));
  assert.match(store, /--pattern "marktab-\$VERSION\.zip"/);
  assert.match(store, /Release \$TAG is not published/);

  // No rebuild: the store must receive the byte-identical asset the release carries.
  assert.doesNotMatch(store, /npm ci|npm run build|npm run package|vite/);
});

test('Chrome Web Store secrets are confined to the store submission step', async () => {
  const store = await readStoreWorkflow();
  const submitStart = positionOf(store, '- name: Submit to Chrome Web Store');
  const summaryStart = positionOf(store, '- name: Summarize store failure');
  const submitStep = store.slice(submitStart, summaryStart);
  for (const name of ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_PUBLISHER_ID', 'CWS_ITEM_ID']) {
    assert.equal((store.match(new RegExp(`\\$\\{\\{ secrets\\.${name} \\}\\}`, 'g')) ?? []).length, 1);
    assert.match(submitStep, new RegExp(`${name}: \\$\\{\\{ secrets\\.${name} \\}\\}`));
  }
});

test('the Chrome guide documents the two-step release and store path', async () => {
  const chrome = await readFile(chromeGuidePath, 'utf8');
  assert.match(chrome, /Publish to Chrome Web Store/);
  assert.doesNotMatch(chrome, /publish_github_release_only/);
  assert.match(chrome, /Edge/);
  assert.match(chrome, /retired|withdrawn/i);
  assert.doesNotMatch(chrome, /resume_edge_upload_operation_id|skip_chrome_web_store|edge:publish/);
});

test('CI runs typecheck, tests, build, validation and the end-to-end suite', async () => {
  const ci = await readFile(ciPath, 'utf8');
  for (const command of ['npm ci', 'npm run typecheck', 'npm test', 'npm run build', 'npm run validate']) {
    assert.match(ci, new RegExp(`run: ${command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  }
  assert.match(ci, /npx playwright install --with-deps chromium/);
  assert.match(ci, /npx playwright test/);
  assert.match(ci, /MARKTAB_E2E_CHANNEL: chromium/);
});

test('npm scripts cover the full local verification path', async () => {
  const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8'));
  const scripts = pkg.scripts;
  for (const name of ['dev', 'build', 'typecheck', 'test', 'test:unit', 'test:scripts', 'test:e2e', 'validate', 'package', 'check:firefox']) {
    assert.equal(typeof scripts[name], 'string', `package.json is missing the ${name} script.`);
  }
  assert.match(scripts.test, /test:unit/);
  assert.match(scripts.test, /test:scripts/);
  assert.match(scripts['test:scripts'], /node --test scripts\/\*\.test\.mjs/);
  assert.match(scripts['test:e2e'], /playwright test/);
  assert.equal(scripts.package, 'node scripts/package-release.mjs');
  assert.equal(scripts['package:firefox'], 'node scripts/package-release.mjs --target=firefox');
});

test('retired v2 layout test is gone', async () => {
  await assert.rejects(access(fileURLToPath(new URL('./newtab-layout.test.mjs', import.meta.url))));
});

test('retired Edge publishing is gone from the repository', async () => {
  for (const file of [
    '../EDGE_STORE_SUBMISSION.md',
    './edge-api.mjs',
    './edge-api.test.mjs',
    './edge-publish.mjs',
    './edge-publish.test.mjs',
  ]) {
    await assert.rejects(access(fileURLToPath(new URL(file, import.meta.url))), `${file} should not exist.`);
  }
  const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8'));
  assert.equal(pkg.scripts['edge:publish'], undefined);
});
