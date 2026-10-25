import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INDEX } from '@/core/bookmarks';
import { bookmarkIndex, indexStatus, startBookmarkSync } from '@/core/bookmarks/store';
import type { RawBookmarkNode } from '@/core/bookmarks/types';
import { createFakeChrome, type BookmarkEventName, type FakeChrome } from './helpers/fakes';

/**
 * Firefox's `chrome.bookmarks` has no `onChildrenReordered`, `onImportBegan` or
 * `onImportEnded` (MDN compat data). Subscribing unconditionally threw
 * `undefined.addListener` inside the page's first effect, so no index was ever
 * built and the UI sat on its skeleton.
 */
const FIREFOX_MISSING_EVENTS: readonly BookmarkEventName[] = [
  'onChildrenReordered',
  'onImportBegan',
  'onImportEnded',
];

const FIREFOX_TREE: RawBookmarkNode[] = [
  {
    id: 'root________',
    title: '',
    children: [
      {
        id: 'toolbar_____',
        title: 'Bookmarks Toolbar',
        dateAdded: 100,
        children: [
          { id: '10', title: 'GitHub', url: 'https://github.com/', dateAdded: 500 },
          { id: '11', title: 'MDN', url: 'https://developer.mozilla.org/', dateAdded: 600 },
        ],
      },
      {
        id: 'menu________',
        title: 'Bookmarks Menu',
        dateAdded: 110,
        children: [{ id: '20', title: 'News', url: 'https://news.ycombinator.com/', dateAdded: 700 }],
      },
    ],
  },
];

/** Installs a bookmarks API shaped like Firefox's, with the given tree. */
function installFirefoxChrome(tree: RawBookmarkNode[]): FakeChrome {
  const chrome = createFakeChrome({ tree });
  // The fake models Chrome; deleting the members Firefox lacks is the point of
  // this test, so an index-signature view is the honest handle here.
  const events = chrome.bookmarks as unknown as Record<string, unknown>;
  for (const name of FIREFOX_MISSING_EVENTS) delete events[name];
  chrome.install();
  return chrome;
}

describe('startBookmarkSync on a Firefox-shaped bookmarks API', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    bookmarkIndex.value = EMPTY_INDEX;
    indexStatus.value = 'idle';
  });

  it('subscribes only to the events that exist and unsubscribes without throwing', async () => {
    const chrome = installFirefoxChrome(FIREFOX_TREE);
    let stop = (): void => {};

    expect(() => {
      stop = startBookmarkSync();
    }).not.toThrow();

    chrome.fireBookmarkEvent('onCreated');
    await vi.advanceTimersByTimeAsync(300);

    expect(chrome.bookmarks.getTree).toHaveBeenCalledTimes(1);
    expect(indexStatus.value).toBe('ready');
    expect(bookmarkIndex.value.counts.bookmarks).toBe(3);

    expect(() => stop()).not.toThrow();

    chrome.fireBookmarkEvent('onCreated');
    await vi.advanceTimersByTimeAsync(300);
    expect(chrome.bookmarks.getTree).toHaveBeenCalledTimes(1);
  });

  it('keeps rebuilding on the events Firefox does have', async () => {
    const chrome = installFirefoxChrome(FIREFOX_TREE);
    const stop = startBookmarkSync();

    chrome.bookmarks.setTree([
      {
        id: 'root________',
        title: '',
        children: [
          {
            id: 'toolbar_____',
            title: 'Bookmarks Toolbar',
            children: [{ id: '10', title: 'GitHub', url: 'https://github.com/' }],
          },
        ],
      },
    ]);
    chrome.fireBookmarkEvent('onMoved');
    await vi.advanceTimersByTimeAsync(300);

    expect(bookmarkIndex.value.counts.bookmarks).toBe(1);
    expect(bookmarkIndex.value.rootIds).toEqual(['toolbar_____']);
    stop();
  });
});
