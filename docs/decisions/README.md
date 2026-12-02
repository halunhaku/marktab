# Architecture decisions

MarkTab 3 was rebuilt from the product definition up. Every entry below records a
decision that a future maintainer would otherwise have to reverse-engineer, with
the alternative that was considered and why it lost. Earlier decisions that were
superseded are kept with an explicit **Superseded by** line rather than deleted.

---

## ADR-001 — Ship Preact + Signals instead of React, Vue or Svelte

**Status:** accepted (2026-10)

**Context.** The new tab page is a cold-start-critical surface: Chrome creates it
on every new tab, and the first paint happens while the user is already deciding
where to go. The v2 implementation was a 58 KB hand-written `newtab.js` that
rebuilt its DOM imperatively; it worked but had no component model, no types and no
testable seams.

**Decision.** Preact 11 with `@preact/signals`, bundled by Vite 8.

**Alternatives.**
- *React 19* — familiar, but the runtime plus `react-dom` costs roughly 45 KB gzip
  before a single component renders, and reconciliation of a 5 000-row folder list
  needs manual virtualisation anyway.
- *Vue 3* — similar bundle cost to React, and its SFC tooling adds a second
  language (template DSL) inside a codebase that is otherwise plain TypeScript.
- *Svelte 5* — smallest runtime of the four, but the compiler's runes are close
  enough in spirit to signals that the win is small, while its ecosystem is thinner
  for the low-level, non-UI work this project is mostly made of (a search index, a
  storage migration, a bookmark tree).

**Consequences.** Components are functions returning VNodes; state is signals, so
reading `settings.value` inside a component subscribes it and no manual
`useMemo`/dependency arrays are needed for derived data. The whole UI layer is plain
TypeScript, which is what makes the core testable in `happy-dom` without a browser.

---

## ADR-002 — A rebuild, not a refactor

**Status:** accepted (2026-10)

**Context.** The v2 extension had a working data model but its UI layer was a single
58 KB script paired with a 65 KB stylesheet, both keyed to DOM ids. Adding the
product's core interaction (a command palette over every bookmark) would have meant
threading new global state through the same script.

**Decision.** Keep the domain problems that were already solved well — bookmark
indexing, search ranking, settings normalisation, legacy migration — and rebuild
everything else: routing, state, components, styles, build, tests, release tooling.

**Consequences.** The v2 runtime files (`newtab.js`, `styles.css`, `popup.js`, the
root `manifest.json`, the root `_locales`) are deleted rather than kept alongside.
The previous implementation remains recoverable from git history and from the
`v2.1.1` tag, which the release workflow never rewrites.

---

## ADR-003 — Keep the domain core, and keep it UI-free

**Status:** accepted (2026-10)

**Context.** `src/core/**` (bookmark index, fuzzy search, settings + migration,
recent/pin store, i18n, browser API wrappers) was written for the rebuild before the
UI existed, and it is the part of the codebase with the most logic per line.

**Decision.** The core stays as the single source of truth for behaviour, keeps
zero imports from `src/ui/**`, and is the only layer allowed to touch `chrome.*`
(through `core/platform`). `src/ui/**` reads core signals and calls core commands.

**Consequences.** Core can be unit-tested with a fake `chrome` object and no DOM;
UI code cannot smuggle browser APIs in. The rule is enforceable by a lint-free
convention: if a file under `src/ui/**` imports from `core/platform/chrome`, it is
a bug.

---

## ADR-004 — One accent family, no user-configurable theme colour

**Status:** accepted (2026-10) — the rule stands, the colour is superseded by
[ADR-022](#adr-022--a-single-ochre-accent-family-no-user-configurable-colour)

**Context.** v2 shipped an accent-colour selector. It multiplied every visual state
by N themes, and it was the most common source of unreadable combinations.

**Decision.** Exactly one accent family (`#5b6cff` light / `#7aa2ff` dark) plus a
light/dark/system switch. Density (comfortable/compact) and motion
(system/reduced/full) are separate axes because they change information density and
comfort rather than hue.

**Consequences.** Every component can assume one contrast pair for interactive
surfaces; the accent is also the only saturated colour in the UI, which is what
gives the interface its calm reading. The accent is not exposed in settings, and a
future contribution adding one would have to justify re-testing the whole token
matrix.

---

## ADR-005 — Sans-serif headings, monospace numerals

**Status:** superseded by [ADR-023](#adr-023--a-local-serif-for-the-greeting-and-a-pages-own-title)
(2026-10); the monospace-numerals half still stands and is restated there

**Context.** The v2 design system paired a serif display face with sans body text.
That pairing reads as editorial, and it fights the product's actual tone: a
keyboard-first tool that renders mixed English/Chinese bookmark titles.

**Decision.** One sans stack for all text (system UI fonts per platform, with
PingFang SC / Microsoft YaHei / Noto Sans SC for CJK), and `--font-mono` for
counts, dates, hosts and clocks.

**Consequences.** Hierarchy now comes from weight and tracking rather than from a
second family, which keeps Latin and CJK on the same baseline grid. No web fonts
are downloaded — an offline extension must not depend on a font CDN, and a FOUT on
every new tab would be worse than any typographic nicety.

---

## ADR-006 — Blur is spent on two surfaces only

**Status:** superseded by [ADR-024](#adr-024--zero-blur-and-opacity-only-motion) (2026-10):
the paper language has no blur budget at all

**Context.** `backdrop-filter` is the most expensive thing a page can put in a
composited layer, and on a new tab page it runs while the index is still building.

**Decision.** Blur is allowed on exactly two surfaces: the navigation rail and the
overlay scrim (command palette, dialog). All other translucency is plain
`rgb(... / a)` over an opaque canvas.

**Consequences.** Scrolling a folder never blurs live content behind it. The rule is
checkable by grepping for `backdrop-filter` — the count is expected to stay at 2.

---

## ADR-007 — Overlays are declared as state, hosted once

**Status:** accepted (2026-10)

**Context.** Context menus and dialogs are usually rendered next to their trigger.
That breaks here: bookmark cards lift on hover (`transform`), and a transformed
ancestor makes `position: fixed` behave like `position: absolute`.

**Decision.** Menus and dialogs are values in `src/ui/state/overlay.ts` signals; a
single `MenuHost` / `DialogHost` at the application root renders them.

**Consequences.** One focus trap, one Escape handler and one outside-click listener
instead of one per trigger; a menu opened from the palette or a folder row is
identical. The cost is that a menu action must be expressible as data (label, icon,
handler) rather than arbitrary JSX — which is also what makes the menu testable.

---

## ADR-008 — Hiding a folder is a preference, never a bookmark operation

**Status:** accepted (2026-10)

**Context.** Large libraries contain folders a user never wants to see on the new
tab (archive, imports, work projects). Deleting them is not acceptable: the
bookmarks are the user's data and the browser's own UI is the place to manage them.

**Decision.** Hiding writes the folder id into `settings.folders.hiddenIds` (which
also hides the subtree, and lives in the synced settings object) and the toast
carries an immediate Undo. Settings exposes the full list with a "show again" action
per entry.

**Consequences.** Every bookmark survives, hiding syncs across devices, and there is
always a reachable recovery path. The hidden list is the only setting that can grow
without bound, so `pruneForSync` trims it to stay inside the 8 KB per-item
`storage.sync` quota.

---

## ADR-009 — Storage schema is additive, migration is one-way and non-destructive

**Status:** accepted (2026-10)

**Context.** v2 stored state under `markTabSettings` and `rainbowBookmarkSettings`;
v3 stores `marktab:settings:v3` (sync) and `marktab:data:v3` (local).

**Decision.** `bootstrapState()` reads the legacy keys, maps them onto the v3 model
once, and writes only the v3 keys. Legacy keys are never written, never rewritten and
never deleted. `loadUserData` and `normalizeSettings` accept unknown or partial
payloads and normalise rather than throw.

**Consequences.** A user who downgrades to v2.1.1 gets their pins and history back
untouched. Migration is idempotent (a second call returns the cached result), and it
runs in the service worker as well as in the page, so it completes even for users who
never open the new tab.

---

## ADR-010 — Permissions stay at five, and none of them can read page content

**Status:** accepted (2026-10)

**Context.** The obvious way to support "bookmark the page I was just on" from the
new tab page is the `tabs` permission, which exposes the URL of every open tab.

**Decision.** Keep `bookmarks`, `favicon`, `search`, `storage`, `activeTab`. The
"bookmark this page" action exists only in the popup, where `activeTab` grants
exactly one tab after an explicit user invocation. `host_permissions` and
`content_scripts` stay empty, and `scripts/validate-release.mjs` fails the build if
that changes.

**Consequences.** MarkTab cannot read page content, cannot see browsing history and
cannot inject anything. The trade-off is deliberate: the new tab page does not offer
"bookmark the last tab", because supporting it would cost a permission that
contradicts the privacy claim on the store listing.

---

## ADR-011 — Resilience over cleverness in the release pipeline

**Status:** accepted (2026-10); the store coupling in it is superseded by
[ADR-026](#adr-026--a-tag-publishes-a-github-release-store-submission-is-a-separate-manual-workflow)
(2026-10-25)

**Context.** A release is published to a store with human review on the other side. v2 had a
draft-based flow that could leave a half-published release if the store rejected the upload.

**Decision.** Keep the v2 flow's shape — tag → verify version → test → **build** → validate →
package → create/refresh a draft GitHub release → publish to the Chrome Web Store → only then
flip the GitHub release out of draft — and add the build step that v3 requires. `npm run
validate` and `npm run package` run against `dist/extension`, the exact tree that was built, and
the zip is reproducible (`SOURCE_DATE_EPOCH`, sorted entries) so a store diff is meaningful.
The Chrome Web Store is the only store in the pipeline: the Edge Add-ons publisher, its API
client, its secrets and its two recovery inputs were removed from the repository, because a
second store doubled the failure surface for a product that only needs one listing
(`CHROME_STORE_SUBMISSION.md#microsoft-edge--publishing-retired`).

**Consequences.** A failure at the store step leaves the GitHub release as a draft; recovering
means re-running the tag with `publish_github_release_only` (Chrome already accepted the
submission) instead of re-uploading to Chrome. No path exists that publishes a GitHub release
for a build the store has not accepted.

**Superseded in part (2026-10-25).** A GitHub-only release is a legitimate release: it has users
and it carries the Firefox package, so withholding it until a store review finishes is the wrong
coupling. ADR-026 removes the store from `release.yml` entirely, which also retires
`publish_github_release_only` — no draft is ever held for a store verdict.

---

## ADR-012 — The shell is a rail plus one content column, and nothing else

**Status:** accepted (2026-10)

**Context.** The new tab page competes with the browser's own chrome for vertical
space: every band above the bookmark list is a band the list does not get. Navigation
(home / recent / pinned / folders), the settings entry point and the library counters
all need a home, and the v2 markup (recoverable from the `v2.1.1` tag) repeated its
chrome per view: a home view with a `home-sidebar`, a folder view with a
`folder-sidebar` and a `folder-toolbar`, each written out separately.

**Decision.** `src/ui/features/app/App.module.css` declares exactly two areas —
`grid-template-columns: var(--rail-w) minmax(0, 1fr)` with
`grid-template-areas: 'rail content'` — and the file header states the rule: "Two
areas, and only two: the navigation rail and the content column." `App.tsx` builds the
rail's contents (`navItems`, `folderItems`, and a `footer` holding the library counters
and the settings `IconButton`) and renders a single `main` whose `inner` div switches
on the route (`RecentView`, `PinnedView`, `SettingsView`, `FolderView`, `HomeView`).
Nothing else is shell chrome: everything that is not the rail or the content column is
an overlay mounted once at the root (`CommandPalette`, `MenuHost`, `DialogHost`,
`ToastHost`) per ADR-007. A view may still own a toolbar *inside* the content column —
`FolderView.tsx` renders `FolderToolbar` for filter, sort, view and visibility — but
that toolbar belongs to the view, not to the shell.

**Alternatives.**
- *A global topbar (product name, view tabs, search field) above the content* — the
  conventional answer, and close to what v2 already had with its `search-bar`; it costs
  a fixed band of height on every route, and its search field would duplicate the
  palette, which runs the same query against the same index behind `Mod+K`.
- *Move navigation into a topbar and drop the rail* — cheapest in vertical space, but
  the folder list is an unbounded tree and no horizontal strip expresses depth; the
  rail's scrollable folder section is where that tree lives.
- *Rail on the folder view only, topbar everywhere else* — two navigation models for
  the same five destinations, and the folder tree would remount on every route change.

**Consequences.** Content gets the full height, and every global control has exactly one
home, so the "one always-visible navigation surface" claim in `docs/design-principles.md`
is a property of the stylesheet rather than a convention. The shell also stays static
while views change: nothing in `App.tsx` re-renders because a view's data changed, which
is why the overlay hosts are siblings of the content column instead of children of a
route. The cost is that a future global control has nowhere to go but the rail footer,
where space is already tight.
---

## ADR-013 — One breakpoint at 1200px: collapsible rail above, transient drawer below

**Status:** accepted (2026-10)

**Context.** The expanded rail is 252 px (`--rail-w` in `src/ui/styles/tokens.css`).
Below some viewport width that stops being affordable, and the two ways to give the
space back are not equivalent: collapsing to icons keeps navigation one click away,
while hiding the rail makes it a modal surface with the focus and dismissal behaviour
that implies.

**Decision.** A single breakpoint, deliberately mirrored in both layers:
`DRAWER_QUERY = '(max-width: 1200px)'` in `App.tsx` ("Must match the drawer media query
in `App.module.css`") and `@media (max-width: 1200px)` in `App.module.css`, with
`useMediaQuery` as the only JS reader of it. Above the breakpoint the rail collapses to
icons: `toggleRail` writes `settings.railCollapsed` (synced, and migrated from v2's
`sidebarCollapsed` in `src/core/settings/migrate.ts`), the shell swaps `--rail-w` for
`--rail-w-rail` (68 px), and the collapsed class is applied only when
`collapsed && !isDrawer`. At or below it the same rail becomes an overlay drawer:
`.railSlot` turns `position: fixed` and off-canvas (`translateX(-102%)`), `.drawerOpen`
slides it back in over a scrim that closes it on click, a fixed `drawerToggle` button
opens it, and `toggleRail` flips the local `drawerOpen` signal instead of touching
settings. Drawer state is never persisted and never outlives its context: an effect
closes it on route change and when `narrow` flips, and while the drawer is open it owns
the screen (`.drawerOpen .drawerToggle { visibility: hidden }`). Only the content
padding changes at 768 px.

**Alternatives.**
- *Icon-only collapse at every width, no drawer* — one mechanism instead of two, but at
  375 px an icon rail still costs 68 px and hides the folder names, which are the only
  reason to show folders at all.
- *A CSS-only drawer (checkbox hack or `:has()`), keeping the breakpoint in one file* —
  the CSS is easy, the behaviour is not: navigating from the drawer must close it, and
  the same button must either persist a setting or flip ephemeral state, so JS needs the
  breakpoint anyway.
- *Persisting the drawer's open state* — a drawer that is open on load covers the content
  the user came for, and a synced flag would open it on a wider device than the one it
  was set on.
- *Two different breakpoints for the two transitions* — more states to test (including
  the width where both apply) for no product reason.

**Consequences.** Exactly one width changes the rail's character, and "collapsed" and
"drawer" are mutually exclusive by construction rather than by convention. The price is
a JS/CSS pair that must agree; a mismatch would leave the toggle writing `railCollapsed`
into settings while the shell renders a drawer, which is why the constant and the media
query carry mutual-reference comments.
---

## ADR-014 — The global key map lives in `App`, while the palette owns its own combobox keys

**Status:** accepted (2026-10)

**Context.** Keyboard is the primary way into this product, so chords have to work
wherever focus happens to be — in a dialog, in a folder filter field, in the palette's
input, or on nothing at all. The characteristic failure is a chord that fires twice, or
fires in the wrong layer.

**Decision.** One `keydown` listener on `window`, installed by the effect in `App.tsx`
whose comment declares the ownership: "Global key map. Everything documented in
Settings → Keyboard lives here." It owns `Escape` with a fixed cascade (close the
drawer, then `closePalette()`, then `closeMenu()`, then `closeDialog()`), `Mod+K`
(close the palette if open, otherwise open it), and the section jumps `Mod+,`, `Mod+1`,
`Mod+2`, `Mod+3`. That set is exactly the table rendered by
`src/ui/features/settings/AboutSection.tsx` (`SHORTCUTS`), so the documentation cannot
drift from the handler without an edit in both files. Surfaces that need keys of their
own handle them locally and stop the event before it can reach that map — `Menu.tsx`,
`Dialog.tsx` and `FolderView.tsx`'s filter escape each call `stopPropagation()` — and
the palette owns the combobox keys that only make sense while it is open: `ArrowUp` /
`ArrowDown`, `Home` / `End`, `Enter`, `Shift+Enter`, `Mod+Enter`, from a `document`
listener bound to its `role="combobox"` field and `role="listbox"` result list, with
`aria-activedescendant` tracking the selection. `App` then delegates explicitly: it
returns early for the section jumps while `paletteOpen.value` is true ("Section jumps
stay out of the way of the palette's own Enter/typing"), keeping only `Mod+K` for
itself.

**Alternatives.**
- *One central shortcut registry consulted by every surface* — the tidy-sounding option,
  and wrong for contextual chords: `Mod+Enter` means "open the selected row in a new tab"
  for a selected row and "search the web with this query" for a raw one, a decision that
  belongs with the result model in `CommandPalette.tsx` (`runWebSearch`), not in a global
  table.
- *Handle everything in `App`, including palette navigation* — would move selection index
  and row identity into the application root and make the palette unusable — and
  untestable — in isolation.
- *Let each overlay own its own `Escape` and drop the global cascade* — the drawer is
  shell state with no component of its own, so the cascade has to live where the drawer
  does; splitting it across surfaces also loses the defined order between palette, menu
  and dialog.

**Consequences.** From the file being edited you can predict where a chord is handled,
and adding a global shortcut means one handler edit plus one `SHORTCUTS` row. The
dependency runs one way on purpose: the global map knows the palette exists
(`paletteOpen`, `inPalette`), while the palette knows nothing about routes. The cost is
two `stopPropagation` boundaries to keep honest, which is why both files comment on
where the map ends.
---

## ADR-015 — The first-run acknowledgement lives in `localStorage`, not in synced settings

**Status:** accepted (2026-10)

**Context.** The welcome card is only for an empty library: `HomeView.tsx` gates it on
`status === 'ready' && !onboardingDismissed.value && pinnedItems.value.length === 0 &&
recentItems.value.length === 0`. Dismissing it has to survive a reload, and the v3
settings object is a synced, normalised, migrated schema (ADR-009) whose shape is the
contract with MarkTab 2.x.

**Decision.** Keep the acknowledgement out of `chrome.storage` altogether:
`src/ui/state/onboarding.ts` stores the plain string `'dismissed'` under
`ONBOARDING_KEY = 'marktab.onboarding.v3'` in `localStorage`, behind an
`onboardingDismissed` signal, a `dismissOnboarding()` command and a
`resetOnboardingForTests()` seam. Every access is wrapped in `try`/`catch`, so storage
being unavailable costs a repeated card rather than a broken page. The module header
states the reason: it is a device-local acknowledgement, not a user preference, and
keeping it out of the synced object is what keeps the storage schema exactly as migrated
from 2.x, with nothing extra to migrate or repair.

**Alternatives.**
- *A boolean in `settings`* — syncs, which is the opposite of what this state means:
  dismissing the card on one machine would hide it on a machine the user has only just
  installed, and the field would then be carried by `normalizeSettings`,
  `prepareForWrite` and the legacy migration forever.
- *`chrome.storage.local`* — the technically correct tier, but it costs the storage
  wrapper, an awaited read on the boot path and a key inside `marktab:data:v3` (which
  holds pins and recents) for a value only this device cares about.
- *A cookie, or state in the URL* — the new tab page has no durable URL to hang state
  on, and a cookie for a UI hint is worse on every axis.

**Consequences.** "Has this person seen the welcome card on this machine?" is answered
without touching the extension's own storage schema, so onboarding can never break
migration or sync, and the state resets trivially in tests. The trade-off is that it is
the one piece of UI state outside the two `chrome.storage` keys, so clearing site data
shows the card again.
---

## ADR-016 — Appearance is painted by a classic boot script over a `localStorage` cache

**Status:** accepted (2026-10)

**Context.** Theme, density and motion come from `chrome.storage.sync`, which is
asynchronous, while MV3 forbids inline scripts. Without something synchronous in front of
the module bundle, a dark-theme user would see one frame of the light background on every
new tab — the most visible regression possible on a page whose entire job is to appear
instantly.

**Decision.** Ship `public/theme-boot.js` as a plain classic script referenced from
`<head>` in `newtab.html` (`<script src="theme-boot.js"></script>`) ahead of the module
entry, and let it read a paint cache rather than the real settings. It reads
`marktab.appearance.v3` — the key exported as `APPEARANCE_CACHE_KEY` by
`src/core/appearance.ts` — out of `localStorage`, resolves `system` against
`prefers-color-scheme` and `prefers-reduced-motion`, and writes `data-theme`,
`data-density`, `data-motion`, `data-booting` and `data-platform` on `<html>` plus
`style.colorScheme`. It has no imports and no side effects beyond those attributes, and
its header records the constraint: "MV3 forbids inline scripts, so this must stay a real
file." Every failure path falls back to the defaults (`system` / `comfortable` / `full`).
`useAppearance` rewrites the cache whenever settings change, applies the resolved
appearance, and deletes `data-booting` once the shell has mounted. The cache is a cache,
never a source of truth: `theme-boot.js` only ever reads a value the app wrote after
reading real settings. `data-platform` exists for the same reason at a smaller scale —
`src/ui/components/Kbd.tsx`'s `isMacPlatform()` reads it, so keycap glyphs are correct in
the first frame instead of flipping from `Ctrl` to `⌘`.

**Alternatives.**
- *Render nothing until `chrome.storage` answers* — no flash, but the new tab page opens
  blank every time, which is the one thing this product cannot do.
- *Inline the boot code in the HTML* — one request fewer, but MV3's CSP forbids it and
  `scripts/validate-release.mjs` fails any built HTML that contains an inline script or
  an inline event handler.
- *Trust the OS preference and ignore the stored theme until hydration* — removes the
  cache and breaks exactly the case the setting exists for: a user on a light OS who
  chose dark.
- *Block on the storage API from a module* — there is no synchronous read; an extension
  page cannot wait for `chrome.storage` before its first paint.

**Consequences.** The first frame matches the last explicit choice, and the marker
attribute keeps the pre-hydration state observable. The costs are structural: a second
storage mechanism whose only legal content is appearance, so losing it degrades to a
flash rather than to wrong state; and a classic script that cannot import anything, so
theme and motion resolution is written twice — once in `theme-boot.js` and once in
`resolveAppearance`. Both files carry comments pointing at the other for that reason, and
`src/entries/newtab/index.tsx` stays thin so the shell mounts in the same task.
---

## ADR-017 — Tests are layered by what they can observe, and the release gate runs all of them

**Status:** accepted (2026-10)

**Context.** Not everything worth testing is observable in the same environment: the
index, the ranking and the migration are pure logic; the release tooling is Node scripts
with their own API clients; and the behaviour a user actually notices — focus order,
overlays, the drawer, the palette's combobox contract, real `chrome.bookmarks` — only
exists in a real browser with the extension loaded. One runner would mean testing two of
those three against fakes.

**Decision.** Three layers, each with a stated job:
- `npm run test:unit` → `vitest run`. `vitest.config.ts` runs `tests/unit/**/*.test.ts(x)`
  in `happy-dom` with `tests/unit/setup.ts`, and covers `src/core`. Browser APIs are
  faked per suite through `tests/unit/helpers/fakes.ts`, which deep-clones on write "so a
  test that accidentally shares a mutable reference with the store fails here the same
  way it would in the browser"; `setup.ts` restores timers, unstubs globals, removes the
  `chrome` global and clears `localStorage` after every test. There are no UI component
  tests — the UI is exercised in a browser instead of in a DOM emulator.
- `npm run test:scripts` → `node --test scripts/*.test.mjs` covers the release tooling
  itself (version bump, packaging, the Chrome Web Store client, the workflow shape), so a
  broken release script fails before a tag exists.
- `npm run test:e2e` → `npm run build && playwright test`. `playwright.config.ts` points
  at `tests/e2e` and is pinned to `workers: 1` / `fullyParallel: false` because extension
  state is shared; CI installs Chromium and runs it with `MARKTAB_E2E_CHANNEL=chromium`.
`npm run release:check` chains the layers in dependency order — `typecheck` → `test`
(unit + scripts) → `build` → `validate` → `package` — which is the same sequence the tag
flow of ADR-011 runs. What makes the strategy binding rather than aspirational is
`scripts/validate-release.mjs`, which asserts against the *built* tree: the required
runtime files exist; no `.map`, `.ts`/`.tsx` or `.md` file ships; permissions are exactly
the five allowed ones; `host_permissions`, `optional_permissions` and `content_scripts`
stay empty; the CSP is not permissive; `chrome_url_overrides.newtab`,
`action.default_popup`, `background.service_worker` (module) and the manifest version
match the package; no HTML carries an inline script, inline handler, `javascript:` URL,
remote script or remote stylesheet; no JS matches `eval`, `new Function`,
`document.write`, `XMLHttpRequest`, `fetch` or an analytics SDK name; both locale files
carry their message keys; the payload stays inside the JS/CSS/total budgets; and the store
documents exist and mention each permission.

**Alternatives.**
- *Component tests in `happy-dom` for the UI* — cheaper than a browser, but the
  interactions this project cares about (ADR-007's hosted overlays, the drawer,
  `chrome.bookmarks`, favicon URLs) would all be tested against a fake browser instead of
  a real one.
- *One Playwright suite covering the pure logic too* — turns a ranking regression into a
  slow browser failure with no useful diff, and makes the fast feedback loop depend on a
  browser download.
- *Replace `validate-release.mjs` with the store consoles' review checklists* — those
  checks encode store rules and the privacy claims made on the listing; a checklist that
  is not executed by CI is a checklist that gets skipped on a rushed release.
- *Coverage thresholds on the unit suite* — measures lines rather than the behaviours
  above, and rewards shallow tests over the performance and migration tests that guard
  the risky parts.

**Consequences.** A green `release:check` means the payload is shippable, not merely that
it compiles; the pure logic runs in milliseconds under `happy-dom`; and the release
scripts are tested like product code. The browser layer the harness was built for now exists:
`tests/e2e/**` holds the specs that exercise what `happy-dom` cannot — first run and the empty
states, the global key map, the rail drawer below 1200px, bookmarks created while the page is
open, folder navigation, filtering, sorting and layout persistence, palette search across
titles, URLs and folder names, opening a result in a new tab, pin and recent persistence across
a reload, delete-with-undo writing back to `chrome.bookmarks`, hidden-folder recovery, theme,
density, motion and language, the v1/v2 migration path, and the popup — plus a 3 000-bookmark
performance guard that fails if boot, search latency or a single long task exceeds a stated
budget. The fixtures load the unpacked `dist/extension` in a throwaway persistent profile and
seed bookmarks, clear state and plant legacy profiles from inside the MV3 worker.
---

## ADR-018 — Search scores the whole index per keystroke; the index is one non-recursive pass

**Status:** accepted (2026-10)

**Context.** The command palette filters the entire library while the user types, and
libraries of 20 000 bookmarks are normal for this product's audience. Two costs have to
stay bounded: the index build, which repeats after every `chrome.bookmarks` mutation, and
the search itself, which runs while the page is already painting.

**Decision.** Two rules, each stated at the code that has to obey it.
1. *One pass, no recursion, normalise once.* `buildIndex` in
   `src/core/bookmarks/index.ts` walks the `chrome.bookmarks.getTree()` output with an
   explicit `Frame` stack — "Single pass over the tree, no recursion (deep trees stay
   safe), and every string that the matcher needs is lower-cased exactly once". It emits
   the flat `bookmarks`/`folders` arrays plus the `byId`, `byFolder` and `childFolders`
   maps, and every entry carries its pre-lowered fields (`sTitle`, `sPath`, `sUrl`), so
   breadcrumbs, folder contents and root lookups are map reads and scoring never
   lower-cases anything.
2. *Score everything, allocate nothing per comparison, cap only the output.* `fieldScore`
   in `src/core/bookmarks/search.ts` is "Branch-light and allocation-free: the whole index
   is scored on every keystroke, so this runs hundreds of thousands of times per search",
   on top of the primitives in `src/core/util/fuzzy.ts` ("Both are allocation-free (no
   regex, no normalisation beyond the caller's pre-lowered fields)"). `SearchOptions.limit`
   and `folderLimit` cut the *returned* hits and are documented as "Maximum bookmark hits
   returned (scoring still covers the whole index)"; the palette passes `limit: 40,
   folderLimit: 8` from `CommandPalette.tsx`. Shared constants (`NO_MATCH`,
   `FOLDER_NO_MATCH`) stand in for per-call objects, and `searchIndex` reports its own
   `elapsedMs`.
The search path is deliberately not debounced: `debounce` from `src/core/util/timing.ts`
is used where the latency is invisible — the bookmark-reload subscription (220 ms),
settings persistence and userdata persistence — while the palette calls `searchIndex`
synchronously, in the same tick as the keystroke. The reload itself is serialised:
`reloadBookmarks` in `src/core/bookmarks/store.ts` keeps one in-flight promise and re-runs
once if events arrived while it was running.
Guards: `tests/unit/bookmarks-search.test.ts` builds 200 folders × 100 bookmarks
(`PERF_FOLDERS`, `PERF_PER_FOLDER`), asserts `PERF_INDEX.counts.bookmarks === 20_000`,
and requires a warm `searchIndex` over that index to finish in under 150 ms *and* to
report 200 total matches — the cap narrows the output, not the scan.
`scripts/validate-release.mjs` holds the payload side of the same budget (JS 420 KiB, CSS
130 KiB, 1.2 MiB total).

**Alternatives.**
- *Debounce the query, or move it to an idle callback or a worker* — the palette is the
  product's main interaction, so a debounce trades the instant feel away, and a worker
  would need the index and the ranking duplicated to buy a win the 20 000-bookmark test
  says is not needed.
- *Precompute an inverted index or n-gram table during the build* — turns substring lookup
  into a map hit, but multiplies memory, makes every bookmark mutation pay for a rebuild,
  and does nothing for the subsequence path that lets `ghr` find `github.com/react`.
- *Stop scanning once `limit` hits are found* — the tempting micro-optimization, and wrong
  here: ranking is global, so an early exit would drop better matches that appear later in
  browser order and make results depend on folder layout.
- *Match with regexes or normalise tokens at query time* — a line shorter, and an
  allocation plus a compiled pattern per field per keystroke, which is exactly what
  `fuzzy.ts` is written to avoid.

**Consequences.** Typing stays synchronous and results are deterministic for a given query
and index, and the per-comparison cost has to stay trivial forever — which is why the
scoring loop is the place in `src/core` whose comments talk about allocation. The 150 ms
assertion is a regression detector rather than a target: it times a warm call with
`performance.now()` and logs the measured number in CI.


---

## ADR-019 — Migration only ever fills blanks; it never overwrites state that exists

**Status:** accepted (2026-10)

**Context.** MarkTab 3 keeps its state in two new keys (`marktab:settings:v3` in
`storage.sync`, `marktab:data:v3` in `storage.local`) and reads the v1/v2 payload once to
seed them. ADR-009 makes the legacy keys immortal — they are never written or deleted, so
a v2-upgraded user keeps them forever. That makes "a legacy payload exists" true on every
later run and on every new device, and the original condition for migrating,
`settingsRead.value === undefined || !existed`, is false for the *second* device only until
sync delivers the settings key. A security review of the persistence layer (2026-10) showed
the consequence: when sync has v3 settings and this device's local data is still absent,
the bootstrap re-migrated and **overwrote the live settings** with the older v2 payload —
reverting density, motion, language, sort, hidden folders and the custom search template —
and then propagated that reversion to every other device through `watchSettings`
(`src/core/settings/store.ts`). `storage.sync` bringing settings to a device whose local
storage is empty is ordinary behaviour, not an edge case.

**Decision.** Migration runs only when *both* v3 keys are absent and both reads
**succeeded**:

- `settingsMissing`/`dataMissing` in `src/core/state/bootstrap.ts` require
  `value === undefined && error === undefined` — a read that failed is not an absent key, so
  nothing is written on top of data that could not be seen;
- `needsMigration = settingsMissing && dataMissing`, so a partial state never migrates;
- the two writes inside the migration are the only writers, and the "fill the blank" step
  below them fills *only* the missing half, so an existing key is never replaced;
- `hasLegacyPayload` and `migrateLegacyState` require at least one field they actually
  recognise (`LEGACY_FIELDS`), because an empty `markTabSettings: {}` would otherwise report
  itself as an applied migration and rebuild v3 state from defaults — an upgrade that reads
  as "everything was lost".

**Alternatives.**
- *Migrate whenever either key is missing (the original rule)* — the failure above: the
  older payload wins over live settings, and `storage.sync` makes that everyone's settings.
- *Delete the legacy keys after migrating* — makes the condition true only once, but breaks
  the downgrade promise in ADR-009 and in `PRIVACY_POLICY.md`, and silently discards a
  payload the user cannot otherwise recover.
- *Migrate into a "pending" key and merge on next start* — a second schema to maintain for a
  scenario that a one-line condition already handles correctly, and the merge rules
  themselves would have to decide which side is newer.
- *Trust `chrome.storage` reads to succeed* — the wrapper deliberately resolves errors into
  `{ value: undefined, error }` (`src/core/platform/storage.ts`), so treating an error as
  absence writes defaults over data the user still has.

**Consequences.** A v2 installation still upgrades on first run with its theme, engine,
sort, hidden folders, pins and history intact, and the legacy payload is left in place. A
second device now keeps the settings sync delivered and only seeds its own empty local data.
`tests/unit/persistence-guards.test.ts` and the e2e case *"never rewrites settings that
already exist on this profile"* (`tests/e2e/migration.spec.ts`) pin both directions: the
multi-device case must not migrate, and the genuine first run still must.

---

## ADR-020 — One allow-list decides what MarkTab will open

**Status:** accepted (2026-10)

**Context.** Bookmark URLs are data the user did not necessarily type: an import file, a
synced profile or a page that talked someone into saving a link can all put a `javascript:`,
`data:` or `file:` URL into the tree. MarkTab opens bookmark URLs from four places — the
card/row anchor, the context menu's "open in new tab/new window", palette rows and the typed
destination row — and the original guard (`/^(https?|chrome-extension):/`) existed in only
one branch of `openUrl`, the `current`-tab one. The other two branches handed the URL
straight to `chrome.tabs.create` / `window.open`, and `linkAnchorProps` put it in a real
`href`, which browsers treat as a navigation target for middle-click and the native context
menu.

**Decision.** `canOpenUrl()` in `src/core/util/url.ts` is the single allow-list
(`http:`, `https:`, `chrome-extension:`), and it is the first statement of `openUrl` for
every disposition, so a blocked URL cannot reach a tab, a window or the current page.
`linkAnchorProps` consults the same helper: a bookmark whose scheme is not openable renders
an anchor with no `href`, and both its click handlers return early without recording a
visit — nothing opened, so nothing is remembered as opened.

**Alternatives.**
- *Rely on the extension CSP and Chrome's own URL filtering* — the CSP (`script-src 'self'`)
  does block script URLs inside an extension page, which is why this stayed a low-severity
  finding, but it says nothing about `data:`/`file:` in a new tab, and "the browser will
  probably refuse" is not a policy.
- *Filter only the JS paths and leave `href` alone* — leaves middle-click and the native
  context menu as unguarded navigation targets for exactly the URLs the rule exists to stop.
- *Sanitize by rewriting the URL* — MarkTab has no business rewriting a user's bookmark, and
  a rewritten URL that silently points elsewhere is worse than not opening it.

**Consequences.** A bookmark with an unsupported scheme stays visible, is still searchable,
can be renamed, moved, copied or deleted, and simply does not open; the browser's own
bookmark manager remains the place to open it. The rule is one function, used everywhere,
and the extension cannot be used as a launcher for a scheme it did not decide to support.

---

## ADR-021 — A failed write is reported, not swallowed

**Status:** accepted (2026-10)

**Context.** Both stores write on a short debounce
(`src/core/settings/store.ts` 150 ms, `src/core/userdata/store.ts` 120 ms) and dropped the
boolean that `writeKey` returns. `settingsNotice` existed for exactly one case — the
`storage.sync` per-item trim — and nothing in the UI rendered it, so a rejected sync write
(quota) or an exhausted `storage.local` looked identical to a successful save. The user's
next action was built on a change that was not there.

**Decision.** `writeKey`'s result is consumed in both stores: `settingsNotice` becomes
`'sync-write-failed'` on a rejected sync write and is cleared back to the trim notice (or
`null`) by the next successful one, and `userDataWriteError` (exported through
`src/core/state/signals.ts`) mirrors the local write. The settings **Data** section renders
either state as a `role="status"` warning row, translated in both catalogues, styled with
`--warning` — the data is intact, the write is not, which is why it is not an error tone.

**Alternatives.**
- *Retry with backoff inside the store* — hides a systematic failure (a full quota does not
  become empty by waiting) and adds a timer to a page that is open for seconds.
- *Throw from `writeKey`* — every caller is a UI event handler, and an unhandled rejection
  in a Preact event handler is a console error, not a message the user can act on.
- *Only log the failure* — a console line in a new tab page nobody has open is the same as
  silence.

**Consequences.** Silent data loss on the write path is now visible where the user would
look for it, and the two tested paths
(`tests/unit/persistence-guards.test.ts`: a rejected sync write, a rejected local write,
each cleared by the next success) keep it that way.

---

## ADR-022 — A single ochre accent family, no user-configurable colour

**Status:** superseded in part by [ADR-034](#adr-034--three-preset-colour-families-on-an-independent-axis)
(2026-12) — supersedes the colour half of ADR-004

**Context.** The v3 surface was built on a mid-tone blue (`#5b6cff` / `#7aa2ff`) over a
cool grey ramp. The redesign brief asked for a paper surface: warm neutrals, ink text and
printed rules. A blue accent on warm paper reads as a link pasted onto a page, and it was
the only cool element left in the composition.

**Decision.** One accent family, ochre (`#8a3f25` light / `#f0b294` dark), with a soft
wash (`--accent-soft`), a hover tone and an on-accent ink. The aliases the old system used
(`--accent-strong`, `--accent-solid`, `--accent-contrast`, `--accent-border`,
`--accent-soft(er)`) are kept as pointers to those values so no call site had to be
rewritten into a different vocabulary. There is still no accent picker and no second
accent: `--success`, `--warning`, `--error` and `--focus` are status tones, not brand
variants.

**Alternatives.**
- *Keep the blue and change only the neutrals* — the warm ramp with a cool accent is the
  most common "editorial" mistake; the accent stops looking printed.
- *Add a second, decorative tone for markers and badges* — every added tone is another
  contrast pair to re-verify in both themes, and the accent already marks state, focus and
  the one primary action per surface.
- *Expose the accent in Settings* — ADR-004's reasoning is unchanged: N accents multiply
  every visual state.

**Consequences.** Every accent usage is one contrast pair, verified at 5.60:1 (light) and
6.46:1 (dark) as text on the worst surface it lands on, and 7.33:1 / 8.96:1 as a fill
behind `--on-accent`. Status colours are chosen to stay distinguishable from ochre in both
themes (`--success` is a green that is darker in light mode and lighter in dark mode,
never a second warm). `tests/e2e/a11y.spec.ts` remains the enforcement.

---

## ADR-023 — A local serif for the greeting and a page's own title

**Status:** accepted (2026-10) — supersedes ADR-005's "no serif" rule

**Context.** ADR-005 removed the serif because v2 paired a display serif with sans body on
mixed English/Chinese bookmark titles. The paper direction needs a human, printed voice for
the one place the page speaks to the reader (the greeting) and for the title of a page; a
whole serif UI would not survive the density of rows, hosts and counts.

**Decision.** `--font-serif` is a **local-only** stack — `Georgia`, `Times New Roman`,
`Songti SC`, `SimSun`, `serif` — and `--font-heading` points at it. It is applied through
the global `.serif-heading` class in `base.css` to exactly two things: the home greeting,
and the `h1` rendered by `SectionHeader level="page"` (folder, pinned, recent, settings).
`h1..h4` themselves stay sans, so a new heading is sans unless it opts in. Counts, hosts,
dates and the clock stay in `--font-mono` with `font-variant-numeric: tabular-nums`; the
clock's family token is `--font-clock`, a pointer at the mono stack.

**Alternatives.**
- *Ship a webfont (Fraunces, Newsreader, Source Serif)* — an offline extension must not
  fetch a font, and a FOUT on every new tab is worse than any typographic nicety.
- *Serif every heading* — it collapses the hierarchy in dense surfaces and puts CJK
  headings on a different baseline from their own meta line.
- *Serif body text* — unreadable at 12–14 px with mixed Latin/CJK titles.

**Consequences.** Two sizes carry the serif: `--text-3xl` (36 px, the greeting) and
`--text-2xl` (24 px, page titles), both at regular weight — a bold serif at display size
reads as a headline rather than a page. A machine without Georgia/Songti falls back to a
system serif, which is the intended behaviour, not a bug.

---

## ADR-024 — Zero blur, and opacity-only motion

**Status:** accepted (2026-10) — supersedes ADR-006

**Context.** ADR-006 allowed `backdrop-filter` on the rail and the scrim. In the paper
language both are opaque sheets: a blurred rail over warm paper reads as frosted glass and
loses the printed edge that separates the spine from the page, and blurring a new tab page
while its index is still building is the most expensive thing the first paint can do.

**Decision.** `backdrop-filter` appears nowhere; `--rail-blur` / `--scrim-blur` exist at
`0` so a component cannot reach for a value that would reintroduce one. Elevation is spent
on exactly three overlays (palette, menu/dialog, drawer) with a single soft edge
(`--shadow-3`); cards, rows and controls are hairline boxes. Motion is:

| Element | Motion |
| --- | --- |
| hover / press / focus | colour, border and text tone change on the same frame; no movement, no scale, no shadow transition |
| palette, menu, dialog, drawer | opacity `.85 → 1` in `--dur-base` (120 ms); on close an 80 ms non-interactive copy fades out |
| toast, popup "saved" confirmation | opacity `.85 → 1` in `--dur-base` |
| pin icon | opacity `.65 → 1` in `--dur-instant` (50 ms) |
| clock, theme, results, switch, appended rows, desktop collapse | `0 ms` |
| keyboard-triggered open (Enter/Space/Escape/arrows) | `0 ms` |

The primitives live in `src/ui/motion.ts` (Web Animations API) and read `--dur-base`,
`--dur-fast` and `--ease-out` from the element, so `[data-motion='reduced']` and
`prefers-reduced-motion: reduce` collapse them to nothing without a second code path. The same
module mirrors the last input modality onto `<html data-input>`, and `tokens.css` zeroes every
duration under `[data-input='keyboard']`: the CSS-only cues (pin, action cluster, folder
chevron, the popup's saved confirmation) obey the keyboard rule too, which a JS-only check
could not reach. A key press also cancels a fade that is still running, and so does turning on
reduced motion — a preference change applies to what is on screen, not only to the next fade. The
exit duration is its own token (`--dur-exit`, 80 ms, zeroed only by reduced motion): the keyboard
block must not zero it, or a pointer close after typing would skip its fade, and the keyboard rule
is already applied to the close itself. An
overlay's focus, `inert` state and pointer handling are effective on the frame the state
changes, never after the fade: the exit is a copy, not a deferred unmount. Nothing animates
`height`, `width`, `filter`, `backdrop-filter` or `box-shadow`, and the first frame of a
page has no entry animation.

**Alternatives.**
- *Keep the two blurred surfaces for continuity* — they were the only two, and they were
  the two that most contradicted the paper metaphor.
- *Slide or scale panels in* — transform motion at 120 ms reads as a spring; the paper
  language wants a page that is simply there.
- *Transition hover colours over 150–200 ms* — a new tab is opened dozens of times a day,
  and a slow tint makes a keyboard-first surface feel laggy; 80 ms is the longest cue that
  still feels immediate.

**Consequences.** The rule is checkable: `backdrop-filter` is expected to appear zero times
in `src/**`, `--shadow-1` and `--shadow-2` are `none`, and the only `transition` declarations
left in a module animate `opacity` — a hover, a press or a focus change paints on the same
frame it happens, with no transition at all. The cost is that overlays can no longer imply
depth through blur, so the scrim (28% warm ink light / 64% dark) carries it on its own.

---

## ADR-025 — A Firefox build derived from the Chrome manifest, not a second codebase

**Status:** accepted (2026-10)

**Context.** MarkTab ships MV3 for Chrome. Firefox supports `chrome_url_overrides.newtab`, the
`bookmarks`/`storage`/`activeTab` permissions and the `chrome.*` namespace, so the UI and the
domain core run there unchanged — but it has no `background.service_worker` (bug 1573659), no
`favicon` permission and no extension-page `/_favicon/` resolver, and no document URL that opens
its bookmark manager. A second source tree would double every future fix; two hand-maintained
manifests would drift on the first release.

**Decision.** `public/manifest.json` stays the only hand-maintained manifest and `dist/extension`
stays the only store payload. `MARKTAB_TARGET=firefox` switches the same Vite build to
`dist/firefox` with the `firefox112` ES target, and `scripts/firefox-manifest.mjs` derives the
Firefox manifest from the Chrome one (event page instead of a service worker, three permissions,
a fixed `browser_specific_settings.gecko.id` required by `storage.sync`, minimum version 112).
Runtime differences are decided once, in the platform layer: `isFirefoxRuntime()` reads the
`moz-extension://` scheme, `faviconUrl()` returns the site's own `https://<host>/favicon.ico`
there, and the bookmark-manager entry is hidden because Firefox has no page to open.

**Alternatives.**
- *A single manifest for both browsers* — Chrome rejects `background.scripts` and unknown
  permissions; Firefox ignores the service worker and would prompt for permissions that do
  nothing.
- *Keep the `favicon`/`search` permissions in the Firefox manifest* — Firefox has neither, so
  the prompt would promise capability the build does not have.
- *Persist fetched icons in extension storage* — it puts browsing history (hosts) in storage for
  a marginal win; the browser's HTTP cache already covers repeat visits.
- *Publish to AMO* — out of scope: it needs an account, signing and a second release pipeline.

**Consequences.** The Firefox package is a local, temporary load: `npm run check:firefox` builds,
validates and zips it, and `FIREFOX.md` documents the install. Its site-icon request is the only
network flow the project adds, and `README.md`/`PRIVACY_POLICY.md` state it next to the Chrome
claim instead of weakening the Chrome one. `scripts/extension-rules.mjs` holds the privacy and
payload rules both validators enforce, so the Firefox package cannot ship a pattern the Chrome
gate would reject.

---

## ADR-026 — A tag publishes a GitHub Release, store submission is a separate manual workflow

**Status:** superseded in part by [ADR-035](#adr-035--a-published-tag-release-also-submits-to-the-chrome-web-store)
(2026-12) — supersedes the store coupling in ADR-011

**Context.** ADR-011 welded two independent decisions into one pipeline: a pushed `vX.Y.Z` tag
built the extension, created a draft GitHub Release and *submitted the same zip to the Chrome Web
Store*, publishing the draft only after the store API accepted the submission. Store review is
asynchronous and can take days. That made the tag mean "also start a store review", so a release
that was complete on the GitHub side could not be downloaded until a store decision landed, and
"ship it to users" was impossible without also offering a version to Chrome. With the Firefox
package now attached to releases, a release has value even when the store is not involved at
all — that was exactly the v3.2.0 situation: Firefox support to distribute, store submission not
yet wanted.

**Decision.** Split the pipeline by decision, not by step:

- `.github/workflows/release.yml` (tag push, or a manual retry of an existing tag) verifies the
  version, runs tests, builds/validates/packages **both** targets, writes `dist/SHA256SUMS`,
  creates a **draft** release, uploads `marktab-<version>.zip`, `marktab-firefox-<version>.zip`
  and `SHA256SUMS`, then publishes the draft. It holds no store credential and calls no store
  script.
- `.github/workflows/publish-store.yml` (`workflow_dispatch` only) is the only store path. It
  refuses a draft release, verifies the tag against the checked-out `package.json` +
  `public/manifest.json`, downloads the Chrome zip **attached to that release** and submits it
  with `npm run cws:publish`. It never rebuilds, so the store receives the byte-identical asset
  users download.
- The Release body is the `docs/release-log.md` entry for the tag
  (`scripts/release-notes.mjs`), falling back to GitHub's generated notes, so the notes are
  written once.

**Alternatives.**
- *A boolean input on one workflow (`skip_store`)* — the coupling returns the moment someone
  forgets it, and the tag-triggered path still needs every store secret present.
- *Rebuild inside the store workflow* — the deterministic zip would have to match by luck; a
  changed toolchain on the default branch could submit bytes no one downloaded.
- *Publish the release only after store acceptance (ADR-011 as written)* — blocks distribution on
  a third party's review, and makes a storeless release impossible.
- *Attach checksums only, no notes* — a release with two archives and no prose forces the reader
  into `git log`.

**Consequences.** A tag now always yields a downloadable release, and the store can be fed a
version later (or never). The store step is idempotent only by discipline: it is manual and must
be run once per version, and the operator confirms the dashboard state after a failure instead
of re-running blindly. `publish_github_release_only` and the draft-holding recovery mode are gone
with the coupling. `scripts/release-workflow.test.mjs` asserts both shapes — a tag workflow with
no `cws:publish` or `secrets.CWS_*`, and a store workflow with no build step and no non-manual
trigger — so the two decisions cannot quietly merge again.

---

## ADR-027 — Four permissions: `search` is removed, not implemented

**Status:** accepted (2026-11) — supersedes the permission set in ADR-010

**Context.** ADR-010 fixed the permission list at five, including `search`, so that the
palette's "search the web" row could use the browser's configured engine. When the row was
built, it did something simpler: `buildSearchUrl()` composes the engine's URL from the template
in settings and `openUrl()` navigates to it. `grep -rn "chrome.search" src/` returns nothing —
the permission has never had a caller. Meanwhile `PRIVACY_POLICY.md` told users the query goes
through "the browser's search API", which was not true, and the install prompt asked for a
capability the extension does not exercise.

**Decision.** `public/manifest.json` declares `bookmarks`, `favicon`, `storage` and
`activeTab`. `ALLOWED_PERMISSIONS` in `scripts/extension-rules.mjs` drops `search`, so the
release gate now fails if it comes back. The web-search row is unchanged: it still builds a URL
for the engine the user picked and navigates to it.

**Alternatives.**
- *Keep the permission and switch `runWebSearch()` to `chrome.search.query()`* — `chrome.search`
  only uses the browser's **default** engine, ignoring the engine picker that Settings exposes,
  and it reports errors through a callback that would need its own UI. It would also make the
  privacy copy's "the query leaves for the search engine you configured" wrong in the other
  direction.
- *Keep the permission and leave the copy alone* — an unused permission is exactly what store
  review asks about, and the privacy policy would keep describing an API call that does not
  exist. A document that is wrong about its own code is worse than a missing feature.
- *Remove the web-search row instead* — it is one of the palette's four hinted actions and the
  documented "one outgoing data flow"; deleting the feature to save a permission inverts the
  trade.

**Consequences.** The install prompt asks for one capability fewer. `README.md`,
`PRIVACY_POLICY.md`, `CHROME_STORE_SUBMISSION.md`, `AGENTS.md`, `FIREFOX.md` and
`docs/architecture.md` name four permissions, and `scripts/firefox-manifest.test.mjs` asserts the
Chrome manifest never re-declares `search`. The remaining permission claims stay checkable
against named code, which is the property the review relies on.

---

## ADR-028 — Pins are a preference and sync; recents are activity and stay local

**Status:** accepted (2026-11)

**Context.** Both halves of MarkTab's own data lived in one `chrome.storage.local` blob
(`marktab:data:v3`): the pinned bookmark list and the recently-opened list. Pins are
hand-curated — reordering them is a deliberate act, and losing them on a second device is a
regression a user notices immediately. Recents are the opposite: they are derived from what this
machine browsed, and syncing them would ship browsing activity through the sync channel and
across a shared profile.

**Decision.** Pins move to their own key, `marktab:pins:v3`, in `chrome.storage.sync`; recents
stay in `marktab:data:v3` in `chrome.storage.local`. Three rules make the split safe:

1. **Every pin write carries a stamp.** Both the synced key and a device-local mirror
   (`marktab:pins-mirror:v3`, in `chrome.storage.local`) store `{ updatedAt, pins }`, and loading
   picks the **newer** of the three possible sources (synced, mirror, the `pins` array a 3.2.0
   install left in `marktab:data:v3`, which counts as the oldest).
2. **A present-but-empty synced list is a decision.** "Unpin everything" writes `pins: []` with a
   fresh stamp, so no older copy can resurrect the list. That is what the stamp is for: absence and
   emptiness are different facts, and only absence means "this device has never synced pins".
3. **A rejected sync write is recoverable on this device.** `chrome.storage.sync` can reject a
   write (per-item quota, write-rate quota, offline). Without the mirror the change would live in
   memory until the page closed and the next load would silently show the older list as though the
   pin had never been added. With it, the local copy wins on the next load and is adopted back into
   the synced key; `userDataWriteError` records the failure in the meantime.

The local copy inside `marktab:data:v3` is left in place rather than deleted — a downgrade to
3.2.0 still finds its pins — and that key's own `pins` field is written as an empty list so the
payload stays a valid v3 `UserData` for the older build to parse.

**Alternatives.**
- *Sync the whole `data` blob* — it would carry the recent list across devices, which is the
  thing a privacy-first bookmark tool should not do.
- *Keep pins local and drop the sync claim* — simplest, but pins are the one piece of state the
  user builds by hand; keeping them per-device makes the feature feel broken next to synced
  settings.
- *Move the preference into `settings`* — `storage.sync` allows 8 KiB per item and the settings
  object already holds the hidden-folder list; pins grow with the library and would contend for
  that budget, and every pin edit would rewrite the appearance payload.

**Consequences.** Three storage keys instead of one, one more subscription, and a seeding path that
must stay race-free the way the settings/data seeding already is.

`PIN_CAP` (48 — the count whose typical byte size fits the 6 KiB item budget) bounds the list when a
pin is **added**; at the cap the pin is refused with a toast rather than dropping one the user
curated. The cap is not a byte guarantee — long titles and URLs can exceed the budget below 48 — so
`prunePinsForSync` is the second guard, and it trims the **written** copy only: the in-memory list
and the export keep every pin, and the settings surface says that sync is partial instead of
pretending it succeeded. `tests/unit/persistence-guards.test.ts` covers all three: the cap refusal,
an over-budget list trimmed for the synced copy only, and a rejected sync write surviving a reload.

---

## ADR-029 — Pinyin initials live in a committed table, as the lowest-weight field

**Status:** accepted (2026-11)

**Context.** MarkTab's UI is bilingual and its default user is Chinese, but the matcher was
built for latin text: `tokenize` splits on spaces, `indexOfHit` is a substring test and
`subsequenceHit` needs an ordered character match. `书签栏` matched `书签` and nothing else —
typing `sql` on a latin keyboard found nothing, while every comparable extension in the
category (blaztwitcher, chikamichi, Lumno) offers pinyin initials. Chinese folder names are
the normal case in this product's own screenshots (`书签栏`, `其他书签`).

**Decision.** `src/core/util/pinyin.ts` carries a 20 902-character table: one lowercase initial
per codepoint of the CJK Unified Ideographs block (`U+4E00..U+9FA5`). `initialsOf()` maps a
title to its initials and keeps latin letters and digits, so `React 中文` → `reactzw`. The index
builds `sInitials` once per entry in its existing single pass, and the scorer treats `initials`
as the last field in `FIELD_ORDER` with `FIELD_BASE.initials = 210` — below `url` (260), far
below `title` (1000).

**Alternatives.**
- *A pinyin npm package (`pinyin`, `tiny-pinyin`, `pinyin-pro`)* — the third runtime dependency
  in a project whose budget is deliberately two, tens of kilobytes, a supply-chain surface for a
  bookmark extension that claims no network and no remote code, and per-call work that the
  static table does with one `charCodeAt` subtraction.
- *Match initials in the URL and folder path as well* — measured, and rejected: every bookmark
  inside `书签栏` then matches `sql`, and a host like `developer.mozilla.org` matches `dmo`. The
  initials field would stop being a discriminator and start being noise.
- *Rank initials alongside the title* — `sql` would tie with a bookmark actually titled `sql`.
  An abbreviation is a weaker signal than the text it abbreviates, so it scores lower.
- *Full pinyin (`shuqianlan`) instead of initials* — a larger table (readings, not letters),
  and a second matching mode; initials are what a Chinese keyboard user types in practice.
- *Compute the table at build time from ICU* — the build would depend on a platform ICU that
  Node does not expose, so the output would stop being reproducible. Generating it once and
  committing the data is what keeps `npm ci && npm run build` offline and deterministic.

**Consequences.** Typing `sql` finds `书签栏`, `sj` finds `设计`, `blbl` finds `哔哩哔哩`, and the
field ordering means a real title or host hit still wins. Polyphonic characters take one reading
(`重` → `z`, so `zhong` works and `chong` does not); the ten ideographs with no Mandarin reading
map to `?` and match nothing. The table is ~21 KB of source in its own Vite chunk: the new tab
page loads it, and `tests/unit/bookmarks-search.test.ts` still finishes a 20 000-bookmark search
in ~6 ms, so the guard is unchanged at 150 ms. `tests/unit/pinyin.test.ts` pins the readings the
product's own folder names depend on.

---

## ADR-030 — The output cap is a bounded sort, and the rest of ADR-018's scan stays

**Status:** accepted (2026-11) — refines rule 2 of ADR-018, does not replace it

**Context.** ADR-018 fixed `searchIndex` to score the whole index per keystroke and to
"cap only the output". The cap was applied as `hits.sort(compare); hits.length = limit`,
which is correct but does work nobody sees: a query such as `site` matches all 20 000
bookmarks in the benchmark library, so the comparator ran ~20 000 × log₂(20 000) times to
order rows that were then cut to 40. Measured on that library, the full sort cost 2.1 ms
and an insertion into a bounded list of 40 cost 0.28 ms — roughly 1.8 ms of every
keystroke spent ordering discarded rows.

**Decision.** `keepBest(hits, limit, compare)` in `src/core/bookmarks/search.ts` keeps the
list sorted as it grows and only inserts a hit that beats the current worst, then trims to
`limit` in place. It shares `byBookmarkScore` / `byFolderScore` with the old path, so the
**returned rows and their order are identical**; only the work on dropped rows is gone.
The scan itself is untouched — `totalBookmarks` still counts every match, which is what the
"showing the top 40 of 812" hint and the `limit` doc comment promise.

**Alternatives.**
- *Exit the scan once `limit` hits are found* — still wrong for the reason ADR-018 gives:
  ranking is global, so an early exit would make results depend on browser order.
- *Pre-truncate with a score threshold, then sort* — needs a threshold that adapts to the
  query, and gets the boundary case wrong (the 41st hit ties the 40th).
- *A heap of size `limit`* — asymptotically better, but allocates and needs a sift-down per
  replacement; for `limit` in the tens, a sorted array plus binary search measured faster.

**Consequences.** A narrow query takes one comparison per match (it never fills the list),
and only a broad one pays for insertions. `tests/unit/bookmarks-search.test.ts` pins the
equivalence two ways: a `limit` above the match count takes the plain `sort` path, and the
capped call is asserted to return exactly the rows that full sort returns for the same
query — so the two paths cannot drift apart. `limit: 0` returns nothing instead of throwing.

---

## ADR-031 — Normalisation happens once per value

**Status:** accepted (2026-11) — enforces rule 1 of ADR-018

**Context.** `buildIndex` called `hostOf(url)` twice per bookmark (`host` and `sHost`) and
`toLowerCase()` on the same folder path once per **child** of that folder. `hostOf` is a
`new URL()` parse, so a 20 000-bookmark library paid 40 000 parses and one identical path
allocation per sibling — while ADR-018's own rule says every string the matcher needs is
lower-cased exactly once.

**Decision.** A bookmark derives `host`/`sHost`, `title`/`sTitle` and `initials` from single
locals, and a `Frame` carries `parentPathLower` so children inherit one lower-cased path.
Deriving both fields from one value took a 20 000-entry build from 22.8 ms to 14.8 ms (~35%)
with byte-identical output.

**Alternatives.**
- *Memoise `hostOf` in a module-level `Map`* — a cache with no eviction on the boot path, to
  save a call that a local variable removes outright.
- *Lower-case the path in each child frame* — that is the behaviour being removed: the value
  is identical for every sibling, so it is computed where it changes.

**Consequences.** `tests/unit/bookmarks-index.test.ts` asserts `sHost === host`, the
`sInitials` a CJK title produces, and that a folder keeps its own path while its children get
the joined one — so the shared-local refactor cannot silently change a field.

---

## ADR-032 — One owner for the cross-tab subscriptions, and a modal that holds focus

**Status:** accepted (2026-11)

**Context.** `bootstrapState()` installs `watchSettings()` and `watchUserData()` and hands
its caller a `dispose()`; `App.tsx` then called `watchUserData()` a second time on the same
effect. Reading `browser.sync/data` three times and adding a second `onChanged` listener per
key meant every storage event was handled twice, and the second listener was never removed.
Separately, the palette declares `aria-modal="true"` — which promises the page underneath is
inert — but never trapped `Tab`, so the ring walked straight into the rail and content column
behind the scrim.

**Decision.** `App` subscribes only what `bootstrapState` does not, calls the returned
`dispose()` on unmount, and disposes immediately if the page unmounts mid-bootstrap (the
await resolves after the effect already ran its cleanup). `CommandPalette` keeps `Tab` and
`Shift+Tab` inside the panel, cycling the two focusable controls it has (the query field and
the close button) — the rows are options of a combobox, not tab stops.

**Alternatives.**
- *Drop `watchUserData` from `bootstrapState` and let the page own it* — the service worker
  and the popup also bootstrap, so the subscriptions have to live where hydration does.
- *Make the palette rows focusable* — a listbox with `aria-activedescendant` is driven from
  its input; giving every row a tab stop contradicts that pattern and doubles the ring.
- *Rely on `inert` on the background* — the shell is not a single container and the palette
  renders above a scrim that a sibling surface owns.

**Consequences.** `tests/e2e/first-run.spec.ts` presses `Tab` four times and `Shift+Tab`
once with the palette open and asserts the active element stays inside the dialog — the
regression this fixes is only observable in a browser.

---

## ADR-033 — Highlight ranges index the original string, not its lowercase copy

**Status:** accepted (2026-11)

**Context.** `highlightRanges` computed its offsets on `text.toLowerCase()` and returned
them for `text`. That holds only while lower-casing preserves the length, which the default
Unicode mapping does not guarantee: `İ` becomes `i` plus a combining dot, and `ẞ` folds to
`ss`. Every range after such a character then pointed one or more codepoints late, so the
palette emphasised the wrong letters — `İstanbul Rehberi` with the query `rehberi`
highlighted `ehberi`.

**Decision.** `foldForHighlight` folds the title one codepoint at a time, so `folded[i]` is
a lower-cased `text[i]` and an offset found in the folded copy is valid in the source. A
codepoint whose fold still disagrees in length makes the function return `null`, and the row
renders unhighlighted rather than wrongly highlighted — matching still happens on the
index's pre-lowered fields, so the row is found; only the emphasis is dropped.

**Alternatives.**
- *Map offsets back through a fold table* — a table per character to recover an offset the
  per-codepoint fold never loses.
- *Lower-case only ASCII and leave the rest* — makes the emphasis disagree with the matcher,
  which folds the whole string.
- *Use `String.prototype.normalize` and compare folded forms* — correct for equality and
  unusable here: the palette needs offsets into the original string, not a verdict.

**Consequences.** `tests/unit/bookmarks-search.test.ts` pins the `İstanbul` range to the
original text, and a title whose match sits after such a character. The `null` branch is the
honest failure mode: a title the folding cannot align is still searchable, just not
emphasised.

---

## ADR-034 — Three preset colour families on an independent axis

**Status:** accepted (2026-12) — supersedes the "no user-configurable colour" half of ADR-022

**Context.** ADR-004 and ADR-022 rejected an accent-colour picker: an arbitrary hue chosen by
the user multiplies every visual state by N values and was the main source of unreadable
combinations in v2. That reasoning still rules out a colour wheel. It does not distinguish
"the user can pick any hue" from "the product ships three fixed, pre-verified ramps", and a
warm paper surface alone is unsuitable for people who want a cooler or sharper workspace.
Swapping only the accent is not enough either: ADR-022's own alternatives section calls a
cool accent on warm paper the most common editorial mistake.

**Decision.** Add `Palette = 'paper' | 'slate' | 'forest'` as an axis independent of
`ThemeMode = 'light' | 'dark' | 'system'`. A palette replaces the **whole** colour ramp —
neutrals, text tiers, borders, accent, status tones, focus and overlay scrim — so each family
reads as one surface. `paper` keeps the ADR-022 values and stays the default. The axis is
mirrored onto `<html data-palette>` by both `applyAppearance` and the pre-paint
`theme-boot.js`; they share the `PALETTES` whitelist and fall back to `paper` for a missing or
hand-edited value. The setting is additive, so `SETTINGS_SCHEMA` stays at 3.

**Alternatives.**
- *Expose a colour wheel* — ADR-022's objection is unchanged: arbitrary hues cannot be
  contrast-verified, and N hues multiply every state.
- *Swap only the accent* — the exact "cool accent pasted on warm paper" failure ADR-022
  rejected; status tones would also collide with the new accent.
- *Add the families to `ThemeMode`* — `theme: 'system'` resolves against the OS scheme,
  which only yields light/dark. Folding palettes into that enum makes "follow system"
  undefined for two of the values.
- *Bump the settings schema* — the field is additive and every read path has a default;
  a migration would rewrite synced payloads for no benefit.

**Consequences.** Six combinations (3 palettes × 2 resolved themes). Each is audited by
`tests/e2e/a11y.spec.ts` with axe across home, palette, pinned, recent, folder, settings and
popup. All six also pass the same WCAG audit paper was designed to: text tiers ≥ 4.5:1 on
every surface and on `--accent-soft`, accent as text ≥ 4.5:1, `--on-accent` on its fill
≥ 4.5:1, and control outlines ≥ 3:1. `forest` uses an olive accent so `--success` stays
distinguishable. No permission, network request or runtime dependency is added; the cost is
CSS bytes and one more attribute write per appearance change.

---

## ADR-035 — A published tag Release also submits to the Chrome Web Store

**Status:** accepted (2026-12) — supersedes the manual-only half of ADR-026

**Context.** ADR-026 split a welded pipeline so a tag meant "publish a GitHub Release" and
nothing else, with store submission dispatched by hand. That was the right shape in v3.2.0,
when Firefox support shipped without a store submission. In practice the prompt decides
nothing: every tag is already verified, built, packaged and published by `release.yml`, and
the operator only re-enters the same tag so the store workflow can download the zip the
Release already carries.

**Decision.** `publish-store.yml` stays the only store path and still submits the zip attached
to the published Release, but it also triggers on `workflow_run` of a successful `Release`.
The job runs only for a manual dispatch or a successful release whose `head_branch` looks like
a tag — a manual Release retry runs on the default branch and is skipped. The tag is resolved
from `head_branch` and **checked out by ref**, because `workflow_run` otherwise supplies the
default branch and would pair a newer script with an older tag. Validation against
`package.json` and `public/manifest.json` is unchanged. `workflow_dispatch` remains for a
retry and the `chrome-web-store` concurrency group still serialises submissions.

**Alternatives.**
- *Call `npm run cws:publish` from `release.yml`* — ADR-026's reason stands: that workflow
  would hold store credentials and could submit a freshly built zip that differs from the
  Release asset.
- *Trigger on the tag push directly* — the Release may still be a draft; the store workflow
  would have to poll for it and would race the publisher.
- *Keep the manual prompt* — it decides nothing the tag has not already decided, and it is
  the one step that is easy to forget.

**Consequences.** A pushed `vX.Y.Z` tag now means: GitHub Release, then a Chrome Web Store
submission of that exact zip. Chrome review stays asynchronous and unverifiable from CI; the
failure summary says so and the Developer Dashboard remains the source of truth. `release.yml`
still holds no `CWS_*` secret and calls no store script, so ADR-026's separation of credentials
and artefacts is unchanged.
