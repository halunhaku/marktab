import { signal } from '@preact/signals';
import { getBookmarksApi } from '../platform/chrome';
import { EMPTY_INDEX, buildIndex, isIndexEmpty } from './index';
import type { BookmarkIndexData, IndexStatus, RawBookmarkNode } from './types';
import { debounce } from '../util/timing';

export const bookmarkIndex = signal<BookmarkIndexData>(EMPTY_INDEX);
export const indexStatus = signal<IndexStatus>('idle');
export const indexError = signal<string | null>(null);
/** Bumped on every successful rebuild; cheap dependency for memoised views. */
export const indexRevision = signal(0);

let inFlight: Promise<void> | null = null;
let queued = false;

function commit(tree: readonly RawBookmarkNode[]): void {
  const index = buildIndex(tree);
  bookmarkIndex.value = index;
  indexRevision.value += 1;
  indexStatus.value = isIndexEmpty(index) ? 'empty' : 'ready';
  indexError.value = null;
}

/** Reads the browser bookmark tree and rebuilds the search index. */
export async function reloadBookmarks(): Promise<void> {
  if (inFlight) {
    queued = true;
    return inFlight;
  }
  const api = getBookmarksApi();
  if (!api?.getTree) {
    indexStatus.value = 'error';
    indexError.value = 'bookmarks-unavailable';
    return;
  }
  indexStatus.value = bookmarkIndex.value.builtAt === 0 ? 'loading' : indexStatus.value;
  inFlight = (async () => {
    try {
      const tree = (await api.getTree()) as RawBookmarkNode[];
      commit(tree);
    } catch (error) {
      indexStatus.value = 'error';
      indexError.value = String(error);
    } finally {
      inFlight = null;
      if (queued) {
        queued = false;
        void reloadBookmarks();
      }
    }
  })();
  return inFlight;
}

const scheduleReload = debounce(() => {
  void reloadBookmarks();
}, 220);

const BOOKMARK_EVENTS = [
  'onCreated',
  'onRemoved',
  'onChanged',
  'onMoved',
  'onChildrenReordered',
  'onImportBegan',
  'onImportEnded',
] as const;

type BookmarkEvent = (typeof BOOKMARK_EVENTS)[number];

/**
 * Subscribes to browser bookmark mutations and rebuilds the index in the
 * background. Returns an unsubscribe function.
 *
 * The event set is not portable: Firefox implements none of
 * `onChildrenReordered`, `onImportBegan` or `onImportEnded` (MDN compat data),
 * so touching them unconditionally threw `undefined.addListener` inside the
 * page's first effect and left the index empty. Every event is therefore
 * optional, and only the ones that actually subscribed are unsubscribed.
 */
export function startBookmarkSync(): () => void {
  const api = getBookmarksApi();
  if (!api) return () => {};
  const handler = (): void => scheduleReload();
  const subscribed: BookmarkEvent[] = [];
  for (const event of BOOKMARK_EVENTS) {
    const target = api[event];
    if (typeof target?.addListener !== 'function') continue;
    target.addListener(handler);
    subscribed.push(event);
  }
  return () => {
    scheduleReload.cancel();
    for (const event of subscribed) {
      const target = api[event];
      if (typeof target?.removeListener === 'function') target.removeListener(handler);
    }
  };
}

/** Forces a rebuild, bypassing the debounce (used after our own mutations). */
export function refreshBookmarksNow(): Promise<void> {
  scheduleReload.cancel();
  return reloadBookmarks();
}
