import { computed, signal } from '@preact/signals';
import {
  approximateSize,
  readKey,
  storageAvailable,
  subscribeToKey,
  writeKey,
} from '../platform/storage';
import {
  addPin,
  clearRecent,
  emptyUserData,
  frecencyWeights,
  movePin,
  normalizeUserData,
  recordVisit as recordVisitModel,
  removePin,
  removeRecent,
  setPinTitle,
  togglePin,
  type UserData,
} from './model';
import { DATA_KEY, PINS_KEY, PINS_MIRROR_KEY, SYNC_ITEM_BUDGET } from '../settings/types';
import { debounce } from '../util/timing';

/**
 * MarkTab's own data, split across two storage tiers (ADR-028).
 *
 * - **Pins** are hand-curated, so they go to `storage.sync` under `PINS_KEY` and
 *   follow the profile.
 * - **Recents** are this machine's browsing activity, so they stay in
 *   `storage.local` under `DATA_KEY` and never leave the device.
 *
 * Both halves are published through one `userData` signal because every consumer
 * (selectors, search weights, stats) needs them together; only the write path and
 * the change subscriptions are per-key.
 */

export const userData = signal<UserData>(emptyUserData());
export const pins = computed(() => userData.value.pins);
export const recent = computed(() => userData.value.recent);
export const pinsByUrl = computed(() => {
  const map = new Map<string, true>();
  for (const pin of userData.value.pins) map.set(pin.url, true);
  return map;
});
export const recentByUrl = computed(() => {
  const map = new Map<string, true>();
  for (const item of userData.value.recent) map.set(item.url, true);
  return map;
});

let hydrated = false;

/** Set when the last local write failed, so the UI can say so instead of guessing. */
export const userDataWriteError = signal(false);
/**
 * Set when the pin list could not be synced in full.
 *
 * `'quota'` means the payload exceeds the `storage.sync` item budget; the list
 * stays intact locally and is exported in full, but other devices see a prefix.
 * `'full'` means the list is at `PIN_CAP` and a new pin was refused, because the
 * alternative — dropping the oldest pin — is the kind of silent loss ADR-028
 * rules out.
 */
export const pinsNotice = signal<'quota' | 'full' | null>(null);

function reportWrite(ok: boolean): void {
  // Without a storage API there is nothing to persist *to*, which is not a
  // failure worth telling the user about (it is the unit-test/preview case).
  userDataWriteError.value = !ok && storageAvailable();
}

/**
 * Trims a pin list to fit the sync item budget.
 *
 * Only the **written** copy is trimmed: the in-memory list keeps every pin, so a
 * user whose list is over budget still sees it whole on this device and keeps it
 * in an export. The front is kept rather than the tail because pin order is
 * meaningful — the first N are the ones Home shows.
 */
export function prunePinsForSync(pinList: UserData['pins']): {
  pins: UserData['pins'];
  trimmed: boolean;
} {
  if (approximateSize(pinList) <= SYNC_ITEM_BUDGET) return { pins: pinList, trimmed: false };
  let keep = pinList.length;
  while (keep > 0 && approximateSize(pinList.slice(0, keep)) > SYNC_ITEM_BUDGET) {
    keep -= Math.max(1, Math.floor(keep / 8));
  }
  return { pins: pinList.slice(0, Math.max(0, keep)), trimmed: true };
}

/**
 * The `storage.local` half: recents plus the migration receipt.
 *
 * `pins` is written as an empty array so the payload stays a valid `UserData` for
 * a downgrade, which reads the whole object; the real list now lives in the
 * synced key (ADR-028).
 */
function localPayload(value: UserData): UserData {
  const payload: UserData = { schema: 1, pins: [], recent: value.recent };
  if (value.migration) payload.migration = value.migration;
  return payload;
}

/** A pin list as it is stored: the records plus the stamp that orders the copies. */
interface PinSnapshot {
  updatedAt: number;
  pins: UserData['pins'];
}

/** Newest `updatedAt` seen for the pins, so every write can carry a fresh stamp. */
let pinsStamp = 0;

function nextPinStamp(): number {
  pinsStamp = Math.max(Date.now(), pinsStamp + 1);
  return pinsStamp;
}

/**
 * Reads one stored copy of the pin list.
 *
 * Two installs wrote this key before the stamp existed — as a bare array, and as
 * an object without one — so a missing stamp is legal and means "oldest". A stamp
 * that is present but unusable is not the same thing: a string, `NaN` or a
 * negative would make the copy lose every comparison silently. The stamp only
 * orders three copies of one list, so anything that is not a finite, non-negative
 * number degrades to the oldest while every real value is taken as written.
 */
function normalizeSnapshot(raw: unknown): PinSnapshot | null {
  if (Array.isArray(raw)) {
    // A plain array is what a pre-mirror install wrote; treat it as oldest.
    return { updatedAt: 0, pins: normalizeUserData({ pins: raw }).pins };
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as { updatedAt?: unknown; pins?: unknown };
  if (record.pins === undefined) return null;
  const stamp = record.updatedAt;
  const updatedAt =
    typeof stamp === 'number' && Number.isFinite(stamp) && stamp >= 0 ? stamp : 0;
  return { updatedAt, pins: normalizeUserData({ pins: record.pins }).pins };
}

/**
 * Writes the pin list to the synced key **and** its device-local mirror.
 *
 * The mirror is not a second source of truth for display — the newer stamp wins —
 * it is what makes a rejected sync write survivable: without it the change would
 * live only in memory until the page closed (ADR-028).
 */
async function writePins(pinsValue: UserData['pins']): Promise<boolean> {
  const { pins: written, trimmed } = prunePinsForSync(pinsValue);
  if (trimmed) pinsNotice.value = 'quota';
  const snapshot: PinSnapshot = { updatedAt: nextPinStamp(), pins: written };
  const [syncOk, mirrorOk] = await Promise.all([
    writeKey('sync', PINS_KEY, snapshot),
    writeKey('local', PINS_MIRROR_KEY, { updatedAt: snapshot.updatedAt, pins: pinsValue }),
  ]);
  return syncOk && mirrorOk;
}

const persistPins = debounce((pinsValue: UserData['pins']): void => {
  void writePins(pinsValue).then(reportWrite);
}, 120);

const persistRecent = debounce((value: UserData): void => {
  void writeKey('local', DATA_KEY, localPayload(value)).then(reportWrite);
}, 120);

/**
 * Applies a new value and schedules exactly the halves that changed.
 *
 * Pins and recents live in different areas, so comparing them separately keeps a
 * pin edit from rewriting the recent list — and, more importantly, keeps a recent
 * visit from pushing the synced pin list through the write quota.
 */
function commit(next: UserData, previous: UserData): void {
  if (next === previous) return;
  userData.value = next;
  if (!hydrated) return;
  if (next.pins !== previous.pins) persistPins(next.pins);
  if (next.recent !== previous.recent || next.migration !== previous.migration) {
    persistRecent(next);
  }
}

export function isUserDataHydrated(): boolean {
  return hydrated;
}

export interface UserDataLoad {
  pins: UserData['pins'];
  recent: UserData['recent'];
  /** The synced pin key existed, so it is authoritative — even when it is empty. */
  pinsFromSync: boolean;
  /** Local pins were adopted because no synced list existed (ADR-028 seeding). */
  adoptedFromLocal: boolean;
}

/**
 * Reads both halves.
 *
 * The synced pin key is authoritative **once it exists**, including when it holds
 * an empty array: "unpin everything" is a decision, and a stale local copy must
 * not undo it. Only an absent synced key seeds from the local copy that a
 * pre-ADR-028 install still carries — and that copy is left where it is.
 */
export async function loadUserData(): Promise<UserDataLoad> {
  const [pinsRead, mirrorRead, dataRead] = await Promise.all([
    readKey<unknown>('sync', PINS_KEY),
    readKey<unknown>('local', PINS_MIRROR_KEY),
    readKey<unknown>('local', DATA_KEY),
  ]);
  const localData = dataRead.value === undefined ? emptyUserData() : normalizeUserData(dataRead.value);
  const syncedMissing = pinsRead.value === undefined && pinsRead.error === undefined;
  const synced = syncedMissing ? null : normalizeSnapshot(pinsRead.value);
  const mirrored = normalizeSnapshot(mirrorRead.value);
  // The local blob of a pre-ADR-028 install is the oldest possible source.
  const legacyLocal: PinSnapshot | null = localData.pins.length > 0
    ? { updatedAt: 0, pins: localData.pins }
    : null;

  // Newest stamp wins, so a sync write that was rejected (and a change made while
  // offline) is not silently replaced by the older synced list on the next load.
  let winner: PinSnapshot | null = synced;
  for (const candidate of [mirrored, legacyLocal]) {
    if (!candidate) continue;
    if (!winner || candidate.updatedAt > winner.updatedAt) winner = candidate;
  }

  const pins = winner?.pins ?? [];
  pinsStamp = winner?.updatedAt ?? 0;
  // Adopt into the synced key when it is absent or holds an older copy than this
  // device does; an in-sync or newer synced list is left alone.
  const adoptedFromLocal = !synced || (winner !== null && winner !== synced);
  userData.value = { ...localData, pins };
  return { pins, recent: localData.recent, pinsFromSync: !syncedMissing, adoptedFromLocal };
}

export function markUserDataHydrated(): void {
  hydrated = true;
}

export async function flushUserData(): Promise<void> {
  persistPins.flush();
  persistRecent.flush();
}

/** Immediate counterpart of `flushUserData` for direct signal assignments. */
export async function persistUserDataNow(): Promise<void> {
  persistPins.cancel();
  persistRecent.cancel();
  const results = await Promise.all([
    writePins(userData.value.pins),
    writeKey('local', DATA_KEY, localPayload(userData.value)),
  ]);
  reportWrite(results.every((ok) => ok !== false));
}

/** Writes the pin list (synced key + local mirror) immediately. */
export async function persistPinsNow(): Promise<void> {
  persistPins.cancel();
  reportWrite(await writePins(userData.value.pins));
}

/**
 * Adopts a pin list from a source other than the store (migration, import).
 *
 * `source` decides where it is written: migration and import both write pins to
 * the synced key, because that is the authoritative half.
 */
export function replaceUserData(next: UserData): void {
  const normalized = normalizeUserData(next);
  userData.value = normalized;
  hydrated = true;
  persistPins(normalized.pins);
  persistRecent(normalized);
}

export interface PinOutcome {
  /** True when the item is pinned after the call. */
  pinned: boolean;
  /** True when a new pin was refused because the list is at `PIN_CAP`. */
  full: boolean;
}

export function togglePinFor(url: string, title: string): PinOutcome {
  const previous = userData.value;
  const result = togglePin(previous, { url, title });
  if (result.full) {
    pinsNotice.value = 'full';
    return { pinned: false, full: true };
  }
  pinsNotice.value = null;
  commit(result.data, previous);
  return { pinned: result.pinned, full: false };
}

export function pinFor(url: string, title: string): PinOutcome {
  const previous = userData.value;
  const result = addPin(previous, { url, title });
  if (result.full) {
    pinsNotice.value = 'full';
    return { pinned: false, full: true };
  }
  commit(result.data, previous);
  return { pinned: true, full: false };
}

export function unpinFor(url: string): void {
  const previous = userData.value;
  pinsNotice.value = null;
  commit(removePin(previous, url).data, previous);
}

export function movePinnedTo(from: number, to: number): void {
  const previous = userData.value;
  commit(movePin(previous, from, to).data, previous);
}

export function refreshPinTitle(url: string, title: string): void {
  const previous = userData.value;
  commit(setPinTitle(previous, url, title).data, previous);
}

export function recordVisitFor(url: string, title: string): void {
  const previous = userData.value;
  commit(recordVisitModel(previous, { url, title }).data, previous);
}

export function clearRecentHistory(): void {
  const previous = userData.value;
  commit(clearRecent(previous).data, previous);
}

export function forgetRecent(url: string): void {
  const previous = userData.value;
  commit(removeRecent(previous, url).data, previous);
}

export const searchWeights = computed(() => frecencyWeights(userData.value));

/** Mirrors data written by another tab, for both halves. */
export function watchUserData(): () => void {
  const stopPins = subscribeToKey(PINS_KEY, ({ area, newValue }) => {
    if (area !== 'sync') return;
    const snapshot = normalizeSnapshot(newValue);
    if (!snapshot) return;
    persistPins.cancel();
    pinsStamp = Math.max(pinsStamp, snapshot.updatedAt);
    userData.value = { ...userData.value, pins: snapshot.pins };
  });
  const stopMirror = subscribeToKey(PINS_MIRROR_KEY, ({ area, newValue }) => {
    // The mirror only matters when the synced copy could not be written; adopting
    // it here is what makes a failed sync write visible to the other tabs.
    if (area !== 'local') return;
    const snapshot = normalizeSnapshot(newValue);
    if (!snapshot || snapshot.updatedAt <= pinsStamp) return;
    pinsStamp = snapshot.updatedAt;
    userData.value = { ...userData.value, pins: snapshot.pins };
  });
  const stopRecent = subscribeToKey(DATA_KEY, ({ area, newValue }) => {
    if (area !== 'local') return;
    persistRecent.cancel();
    const next = normalizeUserData(newValue);
    userData.value = { ...userData.value, recent: next.recent, migration: next.migration };
  });
  return () => {
    stopPins();
    stopMirror();
    stopRecent();
  };
}
