import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrapState, resetBootstrapForTests } from '@/core/state/bootstrap';
import { hasLegacyPayload, migrateLegacyState } from '@/core/settings/migrate';
import { settingsNotice, settings, userData, userDataWriteError } from '@/core/state/signals';
import { flushSettings, updateSettings } from '@/core/settings/store';
import {
  flushUserData,
  loadUserData,
  pinFor,
  pinsNotice,
  recordVisitFor,
  userData as userDataSignal,
} from '@/core/userdata/store';
import {
  DATA_KEY,
  PIN_CAP,
  PINS_KEY,
  PINS_MIRROR_KEY,
  SETTINGS_KEY,
  SYNC_ITEM_BUDGET,
  cloneDefaults,
} from '@/core/settings/types';
import type { UserData } from '@/core/userdata/model';
import { createFakeChrome, flushMicrotasks } from './helpers/fakes';

/**
 * Guards added after a security review of the persistence layer.
 *
 * They cover three failure modes that are invisible in normal use: migrating over
 * state that already exists, treating an empty legacy record as an upgrade, and
 * dropping a failed write without telling anyone.
 */
const V2_LEGACY = {
  theme: 'dark',
  defaultEngine: 'duckduckgo',
  folderViewMode: 'list',
  sidebarCollapsed: true,
  pinnedBookmarkUrls: ['https://legacy.example/'],
  recentUrls: ['https://legacy.example/'],
};

beforeEach(() => {
  resetBootstrapForTests();
});

describe('bootstrapState never overwrites state it already has', () => {
  it('keeps live v3 settings when a legacy payload is still present', async () => {
    // The multi-device shape: `storage.sync` brings v3 settings, the local data
    // has not synced, and the v2 keys the first device left behind are still
    // there. Migrating here would replace live settings with the older payload.
    const chrome = createFakeChrome({
      sync: {
        markTabSettings: V2_LEGACY,
        [SETTINGS_KEY]: {
          schema: 3,
          theme: 'light',
          railCollapsed: false,
          search: { engine: 'google' },
          folders: { hiddenIds: ['live-folder'] },
        },
      },
    });
    chrome.install();

    const result = await bootstrapState();

    expect(result.migrated).toBe(false);
    expect(result.source).toBe('none');
    // Live preferences survive...
    expect(settings.value.theme).toBe('light');
    expect(settings.value.railCollapsed).toBe(false);
    expect(settings.value.search.engine).toBe('google');
    expect(settings.value.folders.hiddenIds).toEqual(['live-folder']);
    // ...and they are not rewritten from the legacy payload.
    expect(chrome.storage.sync.data[SETTINGS_KEY]).toMatchObject({
      theme: 'light',
      railCollapsed: false,
    });
    // The missing half is seeded empty, not filled with the v2 pins.
    expect(userData.value.pins).toEqual([]);
    expect(chrome.storage.local.data[DATA_KEY]).toMatchObject({ pins: [], recent: [] });
    expect(chrome.storage.sync.data['markTabSettings']).toEqual(V2_LEGACY);
  });

  it('still migrates on a genuine first run', async () => {
    const chrome = createFakeChrome({ sync: { markTabSettings: V2_LEGACY } });
    chrome.install();

    const result = await bootstrapState();

    expect(result.migrated).toBe(true);
    expect(result.source).toBe('markTabSettings');
    expect(settings.value.theme).toBe('dark');
    expect(userData.value.pins.map((pin) => pin.url)).toEqual(['https://legacy.example/']);
    expect(chrome.storage.sync.data['markTabSettings']).toEqual(V2_LEGACY);
  });

  it('adopts state another context committed while it was still reading', async () => {
    // The worker and a page bootstrap concurrently, and they write the same two
    // keys. A bootstrap that decided "both halves are missing" from reads taken a
    // moment earlier must not seed defaults over a migration the other context
    // committed in between — the seed path re-reads first and adopts what it finds.
    const chrome = createFakeChrome();
    chrome.install();
    const committedSettings = { ...cloneDefaults(), theme: 'dark' as const };
    const committedData: UserData = {
      schema: 1,
      pins: [{ url: 'https://other.example/', title: 'Other', addedAt: 1, order: 0 }],
      recent: [],
      migration: { source: 'legacy:markTabSettings', at: 1, items: { pins: 1, recent: 0, foldered: 0 } },
    };

    // Hold the very first read of each area on the value it saw, then let the
    // other context commit before that read resolves: the bootstrap's "missing"
    // decision is stale exactly the way a slow cold start makes it stale.
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const staleFirstRead = (area: 'sync' | 'local'): void => {
      const real = chrome.storage[area].get;
      let held = false;
      chrome.storage[area].get = vi.fn(async (keys) => {
        const snapshot = await real(keys);
        if (!held) {
          held = true;
          await gate;
        }
        return snapshot;
      });
    };
    staleFirstRead('sync');
    staleFirstRead('local');

    const pending = bootstrapState();
    await flushMicrotasks();
    chrome.storage.sync.data[SETTINGS_KEY] = committedSettings;
    chrome.storage.local.data[DATA_KEY] = committedData;
    release();
    const result = await pending;

    expect(result.migrated).toBe(false);
    // Nothing was seeded over the state that appeared mid-bootstrap...
    expect(chrome.storage.sync.data[SETTINGS_KEY]).toEqual(committedSettings);
    expect(chrome.storage.local.data[DATA_KEY]).toMatchObject({
      pins: [{ url: 'https://other.example/' }],
      migration: { source: 'legacy:markTabSettings' },
    });
    // ...and this context adopted it instead of keeping its own defaults.
    expect(settings.value.theme).toBe('dark');
    expect(userData.value.pins.map((pin) => pin.url)).toEqual(['https://other.example/']);
  });

  it('does not write when a storage read failed', async () => {
    const chrome = createFakeChrome({ sync: { markTabSettings: V2_LEGACY } });
    chrome.storage.local.get = vi.fn(async () => {
      throw new Error('storage read failed');
    });
    chrome.install();

    const result = await bootstrapState();

    expect(result.migrated).toBe(false);
    // The legacy payload was not applied...
    expect(settings.value.theme).toBe('system');
    expect(userData.value.pins).toEqual([]);
    // ...and nothing was written on top of the local state we could not read.
    expect(chrome.storage.local.data[DATA_KEY]).toBeUndefined();
  });
});

describe('legacy payload recognition', () => {
  it('rejects empty and unrelated records', () => {
    expect(hasLegacyPayload({ markTabSettings: {} })).toBe(false);
    expect(hasLegacyPayload({ markTabSettings: { somethingElse: 1 } })).toBe(false);
    expect(hasLegacyPayload({})).toBe(false);
  });

  it('accepts a record with one recognised field', () => {
    expect(hasLegacyPayload({ markTabSettings: { theme: 'dark' } })).toBe(true);
    expect(hasLegacyPayload({ rainbowBookmarkSettings: { pinnedBookmarkUrls: [] } })).toBe(true);
  });

  it('reports an empty payload as not applied', () => {
    const outcome = migrateLegacyState({ markTabSettings: {} });
    expect(outcome.applied).toBe(false);
    expect(outcome.source).toBe('none');
  });
});

describe('storage write failures are surfaced', () => {
  it('reports a rejected sync write and clears the notice on the next success', async () => {
    const chrome = createFakeChrome();
    chrome.install();

    chrome.storage.sync.set = vi.fn(async () => {
      throw new Error('MAX_WRITE_OPERATIONS_PER_MINUTE');
    });
    updateSettings({ theme: 'dark' });
    await flushSettings();
    await flushMicrotasks();
    expect(settingsNotice.value).toBe('sync-write-failed');

    chrome.storage.sync.set = vi.fn(async () => undefined);
    updateSettings({ theme: 'light' });
    await flushSettings();
    await flushMicrotasks();
    expect(settingsNotice.value).toBeNull();
  });

  it('reports a rejected local write and clears the flag on the next success', async () => {
    const chrome = createFakeChrome();
    chrome.install();

    chrome.storage.local.set = vi.fn(async () => {
      throw new Error('QUOTA_BYTES exceeded');
    });
    recordVisitFor('https://example.com/', 'Example');
    await flushUserData();
    await flushMicrotasks();
    expect(userDataWriteError.value).toBe(true);

    chrome.storage.local.set = vi.fn(async () => undefined);
    recordVisitFor('https://example.org/', 'Other');
    await flushUserData();
    await flushMicrotasks();
    expect(userDataWriteError.value).toBe(false);
  });

  it('reports a rejected synced pin write the same way', async () => {
    const chrome = createFakeChrome();
    chrome.install();

    chrome.storage.sync.set = vi.fn(async () => {
      throw new Error('QUOTA_BYTES_PER_ITEM exceeded');
    });
    pinFor('https://example.com/', 'Example');
    await flushUserData();
    await flushMicrotasks();
    expect(userDataWriteError.value).toBe(true);

    chrome.storage.sync.set = vi.fn(async () => undefined);
    pinFor('https://example.org/', 'Other');
    await flushUserData();
    await flushMicrotasks();
    expect(userDataWriteError.value).toBe(false);
  });

  it('keeps a pin whose sync write was rejected, across a reload', async () => {
    // The failure this guards: a rejected `storage.sync` write used to leave the
    // change in memory only, and the next load showed the older synced list as if
    // the pin had never been added (ADR-028). The device-local mirror is what
    // makes the pin survive.
    const chrome = createFakeChrome();
    chrome.install();
    await bootstrapState();

    chrome.storage.sync.set = vi.fn(async () => {
      throw new Error('QUOTA_BYTES_PER_ITEM exceeded');
    });
    pinFor('https://survives.example/', 'Survives');
    await flushUserData();
    await flushMicrotasks();
    expect(userDataWriteError.value).toBe(true);

    // A reload: clear the in-memory signals and load from storage again.
    resetBootstrapForTests();
    userDataSignal.value = { schema: 1, pins: [], recent: [] };
    const reloaded = await loadUserData();

    expect(reloaded.pins.map((pin) => pin.url)).toEqual(['https://survives.example/']);
    // ...and it is adopted back into the synced copy on the next boot.
    expect(reloaded.adoptedFromLocal).toBe(true);
  });

  it('lets a newer synced list win over a stale local mirror', async () => {
    // The other direction: device B pinned something, and this device's mirror is
    // older. The synced copy must win, or the two devices would fight forever.
    const chrome = createFakeChrome({
      sync: {
        [PINS_KEY]: {
          updatedAt: 2_000,
          pins: [{ url: 'https://newer.example/', title: 'Newer', addedAt: 1, order: 0 }],
        },
      },
      local: {
        [PINS_MIRROR_KEY]: {
          updatedAt: 1_000,
          pins: [{ url: 'https://older.example/', title: 'Older', addedAt: 1, order: 0 }],
        },
      },
    });
    chrome.install();

    const loaded = await loadUserData();

    expect(loaded.pins.map((pin) => pin.url)).toEqual(['https://newer.example/']);
    expect(loaded.adoptedFromLocal).toBe(false);
  });

  it('never resurrects pins from an older mirror when the synced list is an empty decision', async () => {
    // "Unpin everything" is a decision. A mirror written before it must not bring
    // the pins back — the stamp ordering is what distinguishes the two.
    const chrome = createFakeChrome({
      sync: { [PINS_KEY]: { updatedAt: 2_000, pins: [] } },
      local: {
        [PINS_MIRROR_KEY]: {
          updatedAt: 1_000,
          pins: [{ url: 'https://gone.example/', title: 'Gone', addedAt: 1, order: 0 }],
        },
      },
    });
    chrome.install();

    const loaded = await loadUserData();

    expect(loaded.pins).toEqual([]);
    expect(loaded.adoptedFromLocal).toBe(false);
  });

  it('trims an over-budget pin list for the synced copy only', async () => {
    // The 48-pin cap is not a byte guarantee: long titles can exceed the item
    // budget well below it. The written copy is trimmed, the device keeps all of
    // them, and the settings surface is told.
    const chrome = createFakeChrome();
    chrome.install();
    await bootstrapState();

    const longTitle = 'A'.repeat(400);
    for (let index = 0; index < 30; index += 1) {
      pinFor(`https://long.example/${index}`, `${longTitle} ${index}`);
    }
    await flushUserData();
    await flushMicrotasks();

    const stored = chrome.storage.sync.data[PINS_KEY] as { pins: { url: string }[] };
    const storedBytes = JSON.stringify(stored).length;
    expect(stored.pins.length).toBeLessThan(30);
    expect(storedBytes).toBeLessThanOrEqual(SYNC_ITEM_BUDGET);
    // The device keeps everything...
    expect(userData.value.pins).toHaveLength(30);
    // ...and the mismatch is reported rather than hidden.
    expect(pinsNotice.value).toBe('quota');
    // The export path reads the same signal, so it carries the full list too.
    expect(userData.value.pins).toHaveLength(30);
  });

  it('refuses a pin at PIN_CAP instead of dropping the oldest one', async () => {
    const chrome = createFakeChrome();
    chrome.install();
    await bootstrapState();

    for (let index = 0; index < PIN_CAP; index += 1) {
      pinFor(`https://cap.example/${index}`, `Cap ${index}`);
    }
    expect(userData.value.pins).toHaveLength(PIN_CAP);

    const outcome = pinFor('https://cap.example/overflow', 'Overflow');
    expect(outcome.full).toBe(true);
    expect(pinsNotice.value).toBe('full');
    // The list is unchanged: nothing curated was dropped to make room.
    expect(userData.value.pins).toHaveLength(PIN_CAP);
    expect(userData.value.pins.some((pin) => pin.url.endsWith('overflow'))).toBe(false);

    await flushUserData();
    await flushMicrotasks();
    const stored = chrome.storage.sync.data[PINS_KEY] as { pins: { url: string }[] };
    expect(stored.pins).toHaveLength(PIN_CAP);
  });
});

describe('pin snapshot stamps', () => {
  it('treats an unusable stamp as the oldest copy instead of losing the comparison', async () => {
    // A hand-edited or half-written record can carry a string or a negative
    // stamp. Left as-is it compares as `NaN`, so the copy silently loses to
    // whatever it should have beaten — including a stale mirror.
    const chrome = createFakeChrome({
      sync: {
        [PINS_KEY]: {
          updatedAt: 'yesterday',
          pins: [{ url: 'https://synced.example/', title: 'Synced', addedAt: 1, order: 0 }],
        },
      },
      local: {
        [PINS_MIRROR_KEY]: {
          updatedAt: 1_000,
          pins: [{ url: 'https://mirrored.example/', title: 'Mirrored', addedAt: 1, order: 0 }],
        },
      },
    });
    chrome.install();

    const loaded = await loadUserData();

    // The mirror carries the only usable stamp, so it is the newer copy.
    expect(loaded.pins.map((pin) => pin.url)).toEqual(['https://mirrored.example/']);
  });

  it('keeps a real stamp intact', async () => {
    const chrome = createFakeChrome({
      sync: {
        [PINS_KEY]: {
          updatedAt: 4_102_444_800_000,
          pins: [{ url: 'https://later.example/', title: 'Later', addedAt: 1, order: 0 }],
        },
      },
      local: {
        [PINS_MIRROR_KEY]: {
          updatedAt: 1_000,
          pins: [{ url: 'https://older.example/', title: 'Older', addedAt: 1, order: 0 }],
        },
      },
    });
    chrome.install();

    const loaded = await loadUserData();

    expect(loaded.pins.map((pin) => pin.url)).toEqual(['https://later.example/']);
    expect(loaded.adoptedFromLocal).toBe(false);
  });
});
