export type ThemeMode = 'light' | 'dark' | 'system';
/**
 * A complete preset colour family (ADR-034). Kept on its own axis so
 * `theme: 'system'` still resolves against the OS scheme in any palette.
 * One list feeds the normaliser, the settings control and the paint cache.
 */
export const PALETTES = ['paper', 'slate', 'forest'] as const;
export type Palette = (typeof PALETTES)[number];
export type LanguageSetting = 'auto' | 'en' | 'zh';
export type Density = 'comfortable' | 'compact';
export type MotionSetting = 'system' | 'reduced' | 'full';
export type FolderView = 'grid' | 'list';
export type FolderSortMode = 'manual' | 'title' | 'recent';

export interface Settings {
  schema: number;
  theme: ThemeMode;
  palette: Palette;
  language: LanguageSetting;
  density: Density;
  motion: MotionSetting;
  /** Left navigation rail collapsed to icons. */
  railCollapsed: boolean;
  home: {
    showClock: boolean;
    showPinned: boolean;
    showRecent: boolean;
    showFolders: boolean;
    recentCount: number;
    pinnedLimit: number;
  };
  folders: {
    view: FolderView;
    sort: FolderSortMode;
    hiddenIds: string[];
  };
  search: {
    engine: string;
    customTemplate: string;
    openInNewTab: boolean;
    showFavicons: boolean;
  };
}

export const SETTINGS_SCHEMA = 3;
export const SETTINGS_KEY = 'marktab:settings:v3';
export const DATA_KEY = 'marktab:data:v3';
/**
 * Pins live in their own synced item (ADR-028).
 *
 * They are the one piece of MarkTab state a user builds by hand, so they follow
 * the profile like settings do; the recent list stays local because it is
 * browsing activity. A separate key keeps a pin edit from rewriting the whole
 * appearance payload, and keeps the two within `storage.sync`'s per-item budget.
 */
export const PINS_KEY = 'marktab:pins:v3';
/**
 * Device-local mirror of the pin list.
 *
 * `storage.sync` writes can be rejected (quota) or fail outright. Without a mirror
 * a rejected write would leave the change in memory only: the page closes, the
 * synced key still holds the older list, and the next load silently shows it as
 * though nothing happened. Both keys therefore carry the same `updatedAt` stamp
 * and the newer one wins (ADR-028), so a failed sync write is recoverable on this
 * device and is retried by the next pin edit.
 */
export const PINS_MIRROR_KEY = 'marktab:pins-mirror:v3';
export const DATA_SCHEMA = 1;

/** Legacy keys are read for migration and never written or deleted. */
export const LEGACY_SETTINGS_KEYS = ['markTabSettings', 'rainbowBookmarkSettings'] as const;

export const RECENT_CAP = 200;
/**
 * Upper bound on the pinned list.
 *
 * Pins sync, and `storage.sync` allows 8 KiB per item — `SYNC_ITEM_BUDGET` keeps
 * that at 6 KiB. A realistic pin record (`url`, `title`, `addedAt`, `order`) costs
 * roughly 125 bytes serialised, so 48 of them is about 5.7 KiB: the whole item is
 * the pin list, and it stays inside the budget without a second source of truth.
 * The cap is enforced when a pin is **added**; a list that already exists is never
 * truncated, because dropping pins a user curated is worse than refusing one more
 * (ADR-028).
 */
export const PIN_CAP = 48;
export const HIDDEN_FOLDER_CAP = 2000;

export const RECENT_COUNT_MIN = 3;
export const RECENT_COUNT_MAX = 24;
export const PINNED_LIMIT_MIN = 4;
export const PINNED_LIMIT_MAX = 40;

/** `storage.sync` allows 8 KiB per item; stay well below with headroom. */
export const SYNC_ITEM_BUDGET = 6 * 1024;

export const DEFAULT_SETTINGS: Settings = {
  schema: SETTINGS_SCHEMA,
  theme: 'system',
  palette: 'paper',
  language: 'auto',
  density: 'comfortable',
  motion: 'system',
  railCollapsed: false,
  home: {
    showClock: true,
    showPinned: true,
    showRecent: true,
    showFolders: true,
    recentCount: 8,
    pinnedLimit: 12,
  },
  folders: {
    view: 'grid',
    sort: 'manual',
    hiddenIds: [],
  },
  search: {
    engine: 'google',
    customTemplate: '',
    openInNewTab: false,
    showFavicons: true,
  },
};

export function cloneDefaults(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    home: { ...DEFAULT_SETTINGS.home },
    folders: { ...DEFAULT_SETTINGS.folders, hiddenIds: [] },
    search: { ...DEFAULT_SETTINGS.search },
  };
}
