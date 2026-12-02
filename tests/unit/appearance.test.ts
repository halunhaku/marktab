import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_CACHE_KEY,
  applyAppearance,
  prefersDark,
  prefersReducedMotion,
  readAppearanceCache,
  resolveAppearance,
  watchSystemAppearance,
  writeAppearanceCache,
  type Appearance,
} from '@/core/appearance';
import type { Settings } from '@/core/settings/types';

type ThemeSetting = Settings['theme'];
type MotionSetting = Settings['motion'];

/** `[systemDark=false, systemDark=true]`. */
const EXPECTED_THEME: Record<ThemeSetting, [string, string]> = {
  light: ['light', 'light'],
  dark: ['dark', 'dark'],
  system: ['light', 'dark'],
};

/** `[systemReducedMotion=false, systemReducedMotion=true]`. */
const EXPECTED_MOTION: Record<MotionSetting, [string, string]> = {
  system: ['full', 'reduced'],
  reduced: ['reduced', 'reduced'],
  full: ['full', 'full'],
};

const THEMES: ThemeSetting[] = ['light', 'dark', 'system'];
const MOTIONS: MotionSetting[] = ['system', 'reduced', 'full'];

describe('resolveAppearance', () => {
  it('covers every theme × system-dark × motion × reduced-motion combination', () => {
    let combinations = 0;

    for (const theme of THEMES) {
      for (const motion of MOTIONS) {
        for (const systemDark of [false, true]) {
          for (const systemReducedMotion of [false, true]) {
            const resolved = resolveAppearance(
              { theme, motion, palette: 'paper', density: 'compact', language: 'zh' },
              systemDark,
              systemReducedMotion,
            );

            const expectedTheme = EXPECTED_THEME[theme][systemDark ? 1 : 0];
            const expectedMotion = EXPECTED_MOTION[motion][systemReducedMotion ? 1 : 0];
            expect(resolved).toEqual({
              theme: expectedTheme,
              palette: 'paper',
              motion: expectedMotion,
              density: 'compact',
              locale: 'zh',
            });
            combinations += 1;
          }
        }
      }
    }

    expect(combinations).toBe(THEMES.length * MOTIONS.length * 4);
  });

  it('follows the system preference only for the system theme', () => {
    const base = { palette: 'paper', density: 'comfortable', language: 'auto' } as const;

    expect(resolveAppearance({ ...base, theme: 'light', motion: 'full' }, true, false).theme).toBe('light');
    expect(resolveAppearance({ ...base, theme: 'dark', motion: 'full' }, false, false).theme).toBe('dark');
    expect(resolveAppearance({ ...base, theme: 'system', motion: 'full' }, true, false).theme).toBe('dark');
    expect(resolveAppearance({ ...base, theme: 'system', motion: 'full' }, false, false).theme).toBe('light');
  });

  it('lets an explicit reduced-motion setting win over the system preference', () => {
    const base = { palette: 'paper', density: 'comfortable', language: 'auto' } as const;

    expect(resolveAppearance({ ...base, theme: 'light', motion: 'reduced' }, false, false).motion).toBe(
      'reduced',
    );
    expect(resolveAppearance({ ...base, theme: 'light', motion: 'full' }, false, true).motion).toBe('full');
    expect(resolveAppearance({ ...base, theme: 'light', motion: 'system' }, false, true).motion).toBe(
      'reduced',
    );
    expect(resolveAppearance({ ...base, theme: 'light', motion: 'system' }, false, false).motion).toBe('full');
  });

  it('passes density and language through untouched', () => {
    const resolved = resolveAppearance(
      { theme: 'system', palette: 'forest', density: 'compact', motion: 'system', language: 'zh' },
      false,
      true,
    );

    expect(resolved.palette).toBe('forest');
    expect(resolved.density).toBe('compact');
    expect(resolved.locale).toBe('zh');
  });
});

describe('applyAppearance', () => {
  it('writes the resolved appearance onto the document root', () => {
    const appearance: Appearance = { theme: 'dark', palette: 'paper', density: 'compact', motion: 'reduced', locale: 'zh' };

    applyAppearance(appearance);

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.palette).toBe('paper');
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(document.documentElement.dataset.motion).toBe('reduced');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-palette')).toBe('paper');
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('overwrites a previously applied appearance', () => {
    applyAppearance({ theme: 'dark', palette: 'paper', density: 'compact', motion: 'reduced', locale: 'zh' });
    applyAppearance({ theme: 'light', palette: 'slate', density: 'comfortable', motion: 'full', locale: 'en' });

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.palette).toBe('slate');
    expect(document.documentElement.dataset.density).toBe('comfortable');
    expect(document.documentElement.dataset.motion).toBe('full');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('accepts an explicit document', () => {
    const other = document.implementation.createHTMLDocument('other');
    applyAppearance({ theme: 'dark', palette: 'forest', density: 'compact', motion: 'reduced', locale: 'en' }, other);

    expect(other.documentElement.dataset.theme).toBe('dark');
    expect(other.documentElement.dataset.palette).toBe('forest');
    expect(document.documentElement.dataset.theme).not.toBe('dark');
  });

  it('writes only the four appearance attributes', () => {
    const fresh = document.implementation.createHTMLDocument('fresh');
    expect(fresh.documentElement.attributes).toHaveLength(0);

    applyAppearance({ theme: 'dark', palette: 'forest', density: 'compact', motion: 'reduced', locale: 'en' }, fresh);

    const attributes = [...fresh.documentElement.attributes]
      .map((attribute) => attribute.name)
      .sort();
    expect(attributes).toEqual(['data-density', 'data-motion', 'data-palette', 'data-theme', 'style']);
  });
});

describe('readAppearanceCache / writeAppearanceCache', () => {
  it('round-trips through localStorage', () => {
    const cached = { theme: 'dark', palette: 'forest', density: 'compact', motion: 'reduced' } as const;

    writeAppearanceCache(cached);

    expect(localStorage.getItem(APPEARANCE_CACHE_KEY)).toBe(JSON.stringify(cached));
    expect(readAppearanceCache()).toEqual(cached);
  });

  it('returns null when nothing was cached', () => {
    expect(readAppearanceCache()).toBeNull();
  });

  it('tolerates corrupt JSON and non-object payloads', () => {
    for (const raw of ['{oops', '42', '"dark"', 'true']) {
      localStorage.setItem(APPEARANCE_CACHE_KEY, raw);
      expect(readAppearanceCache()).toBeNull();
    }

    localStorage.setItem(APPEARANCE_CACHE_KEY, 'null');
    expect(readAppearanceCache()).toBeNull();
  });

  it('fills missing fields and drops unknown ones', () => {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify({ theme: 'dark', extra: 1 }));

    expect(readAppearanceCache()).toEqual({
      theme: 'dark',
      palette: 'paper',
      density: 'comfortable',
      motion: 'system',
    });
  });

  it('survives a storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    });

    expect(readAppearanceCache()).toBeNull();
    expect(() => writeAppearanceCache({ theme: 'dark', palette: 'slate', density: 'compact', motion: 'full' })).not.toThrow();
  });
});

describe('system preference helpers', () => {
  it('reads the dark and reduced-motion media queries', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({ matches: query === '(prefers-color-scheme: dark)' })),
    );

    expect(prefersDark()).toBe(true);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('reports both preferences as off when matchMedia is missing', () => {
    vi.stubGlobal('matchMedia', undefined);

    expect(prefersDark()).toBe(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('subscribes to both media queries and unsubscribes on dispose', () => {
    const listeners = new Map<string, Set<() => void>>();
    const mediaQueries = vi.fn((query: string) => {
      const set = new Set<() => void>();
      listeners.set(query, set);
      return {
        matches: false,
        addEventListener: (_type: string, listener: () => void) => set.add(listener),
        removeEventListener: (_type: string, listener: () => void) => set.delete(listener),
      };
    });
    vi.stubGlobal('matchMedia', mediaQueries);

    let calls = 0;
    const dispose = watchSystemAppearance(() => {
      calls += 1;
    });

    expect(mediaQueries).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(mediaQueries).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    const darkListeners = listeners.get('(prefers-color-scheme: dark)');
    const motionListeners = listeners.get('(prefers-reduced-motion: reduce)');
    expect(darkListeners?.size).toBe(1);
    expect(motionListeners?.size).toBe(1);

    for (const listener of darkListeners ?? []) listener();
    expect(calls).toBe(1);

    dispose();

    expect(darkListeners?.size).toBe(0);
    expect(motionListeners?.size).toBe(0);
    for (const listener of darkListeners ?? []) listener();
    expect(calls).toBe(1);
  });

  it('returns a no-op disposer when matchMedia is missing', () => {
    vi.stubGlobal('matchMedia', undefined);

    const dispose = watchSystemAppearance(() => {
      throw new Error('must not be called');
    });

    expect(() => dispose()).not.toThrow();
  });
});

describe('palette in the paint cache', () => {
  it('falls back to paper for a cache written before palettes existed', () => {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify({ theme: 'dark', motion: 'full' }));
    expect(readAppearanceCache()?.palette).toBe('paper');
  });

  it('falls back to paper rather than trusting a hand-edited value', () => {
    for (const palette of ['neon', 'Paper', 7, null, { name: 'slate' }]) {
      localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify({ palette }));
      expect(readAppearanceCache()?.palette).toBe('paper');
    }
  });

  it('round-trips every declared preset', async () => {
    const { PALETTES } = await import('@/core/settings/types');
    for (const palette of PALETTES) {
      writeAppearanceCache({ theme: 'system', palette, density: 'compact', motion: 'full' });
      expect(readAppearanceCache()?.palette).toBe(palette);
    }
  });
});

/** The boot script is a classic script, so it is exercised in a bare VM context. */
describe('theme-boot.js first paint', () => {
  const SOURCE = readFileSync(resolve(process.cwd(), 'public/theme-boot.js'), 'utf8');

  function boot(cached: unknown, systemDark = false): Record<string, string> {
    const attributes: Record<string, string> = {};
    vm.runInNewContext(SOURCE, {
      document: {
        documentElement: {
          setAttribute: (name: string, value: string) => {
            attributes[name] = value;
          },
          style: {},
        },
      },
      navigator: { platform: '' },
      window: {
        matchMedia: (query: string) => ({
          matches: query === '(prefers-color-scheme: dark)' ? systemDark : false,
        }),
        localStorage: { getItem: () => (cached === undefined ? null : JSON.stringify(cached)) },
      },
    });
    return attributes;
  }

  it('paints the cached palette before the app boots', () => {
    expect(boot({ theme: 'dark', palette: 'forest' })['data-palette']).toBe('forest');
    expect(boot({ theme: 'dark', palette: 'slate' })['data-theme']).toBe('dark');
  });

  it('falls back to paper for an old or malformed cache', () => {
    expect(boot({ theme: 'dark' })['data-palette']).toBe('paper');
    expect(boot({ palette: 'neon' })['data-palette']).toBe('paper');
    expect(boot('not an object')['data-palette']).toBe('paper');
  });

  it('still honours the OS scheme independently of the palette', () => {
    const light = boot({ theme: 'system', palette: 'slate' }, false);
    const dark = boot({ theme: 'system', palette: 'slate' }, true);
    expect(light['data-theme']).toBe('light');
    expect(dark['data-theme']).toBe('dark');
    expect(light['data-palette']).toBe('slate');
    expect(dark['data-palette']).toBe('slate');
  });
});
