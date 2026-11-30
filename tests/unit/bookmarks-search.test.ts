import { describe, expect, it } from 'vitest';
import { buildIndex } from '@/core/bookmarks';
import { highlightRanges, searchIndex } from '@/core/bookmarks/search';
import type { BookmarkHit, SearchOutcome } from '@/core/bookmarks/search';
import type { BookmarkIndexData, RawBookmarkNode } from '@/core/bookmarks/types';

function node(id: string, title: string, url?: string): RawBookmarkNode {
  return url === undefined ? { id, title } : { id, title, url };
}

function folderNode(id: string, title: string, children: RawBookmarkNode[]): RawBookmarkNode {
  return { id, title, children };
}

function ids(hits: readonly { entry: { id: string } }[]): string[] {
  return hits.map((hit) => hit.entry.id);
}

function hitFor(outcome: SearchOutcome, id: string): BookmarkHit {
  const hit = outcome.bookmarks.find((candidate) => candidate.entry.id === id);
  if (!hit) throw new Error(`expected a hit for ${id}`);
  return hit;
}

/**
 * One bookmark per match field, each matching `react` with the same "inside a
 * word, not at a word boundary" quality so the field weight is the only thing
 * deciding the order: title `zzreact` > host `myreact` > folder path `xzreact`
 * > url suffix `zzreact`.
 */
const RANK_TREE: RawBookmarkNode[] = [
  folderNode('0', '', [
    folderNode('f1', 'Bookmarks bar', [
      node('t1', 'zzreact guide', 'https://docs.example.com/intro'),
      node('h1', 'Intro', 'https://myreact.example.net/x'),
      node('u1', 'Intro', 'https://other.example.org/zzreact'),
      node('g1', 'React', 'https://github.com/react'),
      folderNode('df', 'Deep', [node('d1', 'Deep link', 'https://deep.example/')]),
    ]),
    folderNode('xzreact', 'xzreact', [node('p1', 'Intro', 'https://plain.example.org/intro')]),
  ]),
];

const RANK = buildIndex(RANK_TREE, 0);

const FREQ_TREE: RawBookmarkNode[] = [
  folderNode('0', '', [
    folderNode('f1', 'Bar', [
      node('a1', 'Alpha tool', 'https://alpha.example/'),
      node('b1', 'Beta tool', 'https://beta.example/'),
    ]),
  ]),
];

const LIMIT_TREE: RawBookmarkNode[] = [
  folderNode('0', '', [
    folderNode('f1', 'Dev alpha', [node('b1', 'Dev one', 'https://dev1.example/')]),
    folderNode('f2', 'Dev beta', [node('b2', 'Dev two', 'https://dev2.example/')]),
    folderNode('f3', 'Dev gamma', [node('b3', 'Dev three', 'https://dev3.example/')]),
  ]),
];

describe('searchIndex field ranking', () => {
  it('ranks title over host over path over url for the same match quality', () => {
    const outcome = searchIndex(RANK, 'react');

    expect(hitFor(outcome, 't1').field).toBe('title');
    expect(hitFor(outcome, 'h1').field).toBe('host');
    expect(hitFor(outcome, 'p1').field).toBe('path');
    expect(hitFor(outcome, 'u1').field).toBe('url');

    expect(hitFor(outcome, 't1').score).toBeGreaterThan(hitFor(outcome, 'h1').score);
    expect(hitFor(outcome, 'h1').score).toBeGreaterThan(hitFor(outcome, 'p1').score);
    expect(hitFor(outcome, 'p1').score).toBeGreaterThan(hitFor(outcome, 'u1').score);
  });

  it('puts an exact whole-title match first, bonuses included', () => {
    expect(ids(searchIndex(RANK, 'react').bookmarks)).toEqual(['g1', 't1', 'h1', 'p1', 'u1']);
  });

  it('scores a folder title match above a folder path match', () => {
    const outcome = searchIndex(RANK, 'bookmarks');
    const byId = new Map(outcome.folders.map((hit) => [hit.folder.id, hit]));

    expect(byId.get('f1')?.field).toBe('title');
    expect(byId.get('df')?.field).toBe('path');
    expect(byId.get('f1')?.score).toBeGreaterThan(byId.get('df')?.score ?? 0);
  });

  it('returns folder hits for the folder path of every matching bookmark', () => {
    const outcome = searchIndex(RANK, 'react');
    expect(outcome.folders.map((hit) => hit.folder.id)).toEqual(['xzreact']);
    expect(outcome.folders[0]?.field).toBe('title');
    expect(outcome.totalFolders).toBe(1);
  });
});

describe('searchIndex abbreviations', () => {
  it('finds github.com/react from the abbreviation ghr', () => {
    const outcome = searchIndex(RANK, 'ghr');
    expect(ids(outcome.bookmarks)).toEqual(['g1']);
    expect(outcome.bookmarks[0]?.field).toBe('url');
  });

  it('prefers the host when the abbreviation is tighter there', () => {
    const index = buildIndex([
      folderNode('0', '', [
        folderNode('f1', 'Bar', [node('m1', 'MDN', 'https://developer.mozilla.org/en-US/')]),
      ]),
    ]);
    const outcome = searchIndex(index, 'dmo');
    expect(ids(outcome.bookmarks)).toEqual(['m1']);
    expect(outcome.bookmarks[0]?.field).toBe('host');
  });

  it('does not fall back to subsequences for very short tokens', () => {
    // `hr` is a subsequence of plenty of urls but shorter than the floor.
    expect(searchIndex(RANK, 'hr').bookmarks).toEqual([]);
  });

  it('never matches characters out of order', () => {
    expect(searchIndex(RANK, 'rctr').bookmarks).toEqual([]);
  });
});

describe('searchIndex multi-token queries', () => {
  it('requires every token to match somewhere (AND)', () => {
    expect(ids(searchIndex(RANK, 'react').bookmarks)).toEqual(['g1', 't1', 'h1', 'p1', 'u1']);
    expect(ids(searchIndex(RANK, 'react guide').bookmarks)).toEqual(['t1']);
    expect(ids(searchIndex(RANK, 'guide').bookmarks)).toEqual(['t1']);
  });

  it('is independent of token order', () => {
    expect(ids(searchIndex(RANK, 'guide react').bookmarks)).toEqual(['t1']);
  });

  it('matches tokens in different fields of the same bookmark', () => {
    expect(ids(searchIndex(RANK, 'react docs').bookmarks)).toEqual(['t1']);
    expect(ids(searchIndex(RANK, 'react intro').bookmarks)).toEqual(['h1', 'p1', 'u1', 't1']);
    expect(ids(searchIndex(RANK, 'react zzreact').bookmarks)).toEqual(['t1', 'u1']);
  });
});

describe('searchIndex scoping and exclusion', () => {
  it('scopes bookmark hits to the given parent folders (no subtree expansion)', () => {
    const scoped = searchIndex(RANK, 'react', { scopeFolderIds: new Set(['f1']) });
    expect(ids(scoped.bookmarks).sort()).toEqual(['g1', 'h1', 't1', 'u1']);
    expect(ids(scoped.bookmarks)).not.toContain('p1');
  });

  it('still matches folders when scoping bookmarks', () => {
    const scoped = searchIndex(RANK, 'react', { scopeFolderIds: new Set(['xzreact']) });
    expect(ids(scoped.bookmarks)).toEqual(['p1']);
    expect(scoped.folders.map((hit) => hit.folder.id)).toEqual(['xzreact']);
  });

  it('drops bookmarks whose parent folder is excluded', () => {
    const outcome = searchIndex(RANK, 'react', { excludeFolders: new Set(['f1']) });
    expect(ids(outcome.bookmarks)).toEqual(['p1']);
    expect(outcome.bookmarks.every((hit) => hit.entry.parentId !== 'f1')).toBe(true);
  });

  it('drops excluded folders from the folder results', () => {
    const outcome = searchIndex(RANK, 'react', { excludeFolders: new Set(['xzreact']) });
    expect(outcome.folders).toEqual([]);
    expect(outcome.totalFolders).toBe(0);
    expect(ids(outcome.bookmarks)).toEqual(['g1', 't1', 'h1', 'u1']);
  });
});

describe('searchIndex limits', () => {
  const index = buildIndex(LIMIT_TREE, 0);

  it('caps bookmark hits but keeps counting every match', () => {
    const outcome = searchIndex(index, 'dev', { limit: 2 });
    expect(outcome.bookmarks).toHaveLength(2);
    expect(outcome.totalBookmarks).toBe(3);
  });

  it('caps folder hits independently', () => {
    const outcome = searchIndex(index, 'dev', { folderLimit: 1 });
    expect(outcome.folders).toHaveLength(1);
    expect(outcome.totalFolders).toBe(3);
    expect(outcome.bookmarks).toHaveLength(3);
  });

  it('returns every match under the default limits', () => {
    const outcome = searchIndex(index, 'dev');
    expect(outcome.bookmarks).toHaveLength(3);
    expect(outcome.folders).toHaveLength(3);
  });

  it('returns an empty outcome for a blank query without touching the index', () => {
    expect(searchIndex(index, '   \t ')).toEqual({
      bookmarks: [],
      folders: [],
      tokens: [],
      totalBookmarks: 0,
      totalFolders: 0,
      elapsedMs: 0,
    });
  });
});

describe('searchIndex frecency weights', () => {
  const index = buildIndex(FREQ_TREE, 0);

  it('breaks ties by title when no weights are supplied', () => {
    expect(ids(searchIndex(index, 'tool').bookmarks)).toEqual(['a1', 'b1']);
  });

  it('promotes a weighted url above an equally-scored one', () => {
    const weights = new Map([['https://beta.example/', 500]]);
    expect(ids(searchIndex(index, 'tool', { weights }).bookmarks)).toEqual(['b1', 'a1']);
  });

  it('ignores weights for urls that did not match', () => {
    const weights = new Map([['https://elsewhere.example/', 100_000]]);
    expect(ids(searchIndex(index, 'tool', { weights }).bookmarks)).toEqual(['a1', 'b1']);
  });
});

describe('highlightRanges', () => {
  it('returns nothing without text or tokens', () => {
    expect(highlightRanges('', ['a'])).toEqual([]);
    expect(highlightRanges('text', [])).toEqual([]);
    expect(highlightRanges('text', [''])).toEqual([]);
  });

  it('finds every occurrence case-insensitively', () => {
    expect(highlightRanges('React and react', ['react'])).toEqual([
      { start: 0, end: 5 },
      { start: 10, end: 15 },
    ]);
    expect(highlightRanges('ReAct', ['react'])).toEqual([{ start: 0, end: 5 }]);
  });

  it('returns ranges sorted by position regardless of token order', () => {
    expect(highlightRanges('and react', ['react', 'and'])).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 9 },
    ]);
  });

  it('merges overlapping and adjacent ranges', () => {
    expect(highlightRanges('react', ['rea', 'eact'])).toEqual([{ start: 0, end: 5 }]);
    expect(highlightRanges('github', ['git', 'github'])).toEqual([{ start: 0, end: 6 }]);
    expect(highlightRanges('reactreact', ['react'])).toEqual([{ start: 0, end: 10 }]);
  });

  it('returns no ranges when nothing matches', () => {
    expect(highlightRanges('github', ['react'])).toEqual([]);
  });

  it('keeps ranges aligned with the original text when casing changes its length', () => {
    // `İ` lower-cases to `i` plus a combining dot in Unicode's default mapping, so
    // the lowered copy is one codepoint longer than the source. A range computed
    // on that copy highlighted `ehberi` instead of `Rehberi`.
    const title = 'İstanbul Rehberi';
    const [range] = highlightRanges(title, ['rehberi']);
    expect(range).toBeDefined();
    expect(title.slice(range!.start, range!.end)).toBe('Rehberi');
  });

  it('still highlights a title that contains such a character outside the match', () => {
    expect(highlightRanges('İzmir React', ['react'])).toEqual([{ start: 6, end: 11 }]);
  });
});

/**
 * Chinese titles.
 *
 * Two things have to work at once here: a literal substring (what a Chinese user
 * types with an IME) and the pinyin initials (what they type on a latin
 * keyboard). Neither may outrank an exact title hit.
 */
const CJK_TREE: RawBookmarkNode[] = [
  folderNode('0', '', [
    folderNode('bar', '书签栏', [
      node('c1', '设计灵感', 'https://dribbble.com/'),
      node('c2', '哔哩哔哩', 'https://bilibili.com/'),
      node('c3', '知乎', 'https://zhihu.com/'),
      node('c4', 'GitHub', 'https://github.com/'),
      folderNode('c5', '开发工具', [node('c6', 'MDN Web Docs', 'https://developer.mozilla.org/')]),
    ]),
  ]),
];

const CJK = buildIndex(CJK_TREE, 0);

describe('Chinese titles and pinyin initials', () => {
  it('finds a Chinese title by its literal substring', () => {
    const outcome = searchIndex(CJK, '设计');
    expect(ids(outcome.bookmarks)).toEqual(['c1']);
  });

  it('finds a Chinese title by its pinyin initials', () => {
    expect(ids(searchIndex(CJK, 'sj').bookmarks)).toEqual(['c1']);
    expect(hitFor(searchIndex(CJK, 'sj'), 'c1').field).toBe('initials');
  });

  it('still prefers a real host match over an initials match', () => {
    // `zh` is both 知乎's initials and its host (`zhihu.com`); the host field
    // outranks initials, so the result is the same bookmark reached the same way
    // it would be for a latin site.
    const outcome = searchIndex(CJK, 'zh');
    expect(ids(outcome.bookmarks)).toEqual(['c3']);
    expect(hitFor(outcome, 'c3').field).toBe('host');
  });

  it('finds a Chinese folder by its initials and reports the initials field', () => {
    const outcome = searchIndex(CJK, 'kfgj');
    expect(outcome.folders.map((hit) => hit.folder.id)).toEqual(['c5']);
    expect(outcome.folders[0]?.field).toBe('initials');
  });

  it('keeps a title match ahead of an initials match for the same token', () => {
    const literal = searchIndex(CJK, 'github');
    expect(hitFor(literal, 'c4').field).toBe('title');
    // Same library, and the initials row is the only one left at the bottom of
    // the ranking rather than above the exact title hit.
    expect(literal.bookmarks[0]?.entry.id).toBe('c4');
  });

  it('lower-cases a latin title so initials and literal search agree', () => {
    expect(ids(searchIndex(CJK, 'GITHUB').bookmarks)).toContain('c4');
    // `MDN Web Docs` has spaces, so only the run-together initials reach it.
    expect(ids(searchIndex(CJK, 'mdnwebdocs').bookmarks)).toEqual(['c6']);
    expect(hitFor(searchIndex(CJK, 'mdnwebdocs'), 'c6').field).toBe('initials');
  });

  it('does not derive initials from a URL or a folder path', () => {
    // Only the title feeds `sInitials`. `dribbble.com` would imply `dc`, and the
    // folder `书签栏` would imply `sql` for every bookmark inside it; neither does.
    expect(ids(searchIndex(CJK, 'dc').bookmarks)).not.toContain('c1');
    expect(ids(searchIndex(CJK, 'sql').bookmarks)).toEqual([]);
    // The host is still its own field: `dmo` reaches MDN through
    // `developer.mozilla.org`, which is what a host match is for.
    expect(hitFor(searchIndex(CJK, 'dmo'), 'c6').field).toBe('host');
  });
});

const PERF_FOLDERS = 200;
const PERF_PER_FOLDER = 100;

function perfTree(): RawBookmarkNode[] {
  const children: RawBookmarkNode[] = [];
  for (let f = 0; f < PERF_FOLDERS; f += 1) {
    const bookmarks: RawBookmarkNode[] = [];
    for (let i = 0; i < PERF_PER_FOLDER; i += 1) {
      const title = i % 100 === 0 ? `Mozilla project ${f}-${i}` : `Site ${f}-${i} docs`;
      bookmarks.push(node(`b${f}-${i}`, title, `https://site-${f}-${i}.example.com/doc/${i}`));
    }
    children.push(folderNode(`f${f}`, `Folder ${f}`, bookmarks));
  }
  return [folderNode('0', '', children)];
}

const PERF_INDEX: BookmarkIndexData = buildIndex(perfTree(), 0);

describe('searchIndex performance', () => {
  it(`searches ${PERF_INDEX.counts.bookmarks} bookmarks in one frame`, () => {
    searchIndex(PERF_INDEX, 'mozilla');
    const started = performance.now();
    const outcome = searchIndex(PERF_INDEX, 'mozilla');
    const ms = performance.now() - started;
    console.log(
      `searchIndex over ${PERF_INDEX.counts.bookmarks} bookmarks took ${ms.toFixed(1)} ms`,
    );

    expect(PERF_INDEX.counts.bookmarks).toBe(20_000);
    expect(outcome.totalBookmarks).toBe(200);
    expect(ms).toBeLessThan(150);
  });

  it('pays nothing measurable for the initials field on a latin-only library', () => {
    // The 20k tree is latin: every `sInitials` mirrors the title, so the extra
    // field is a fifth `indexOf` per token. The budget stays where it was and the
    // measured number is logged, which is how a regression here gets noticed.
    searchIndex(PERF_INDEX, 'site-19');
    const started = performance.now();
    const outcome = searchIndex(PERF_INDEX, 'site-19');
    const ms = performance.now() - started;
    console.log(`initials-aware search over ${PERF_INDEX.counts.bookmarks} bookmarks: ${ms.toFixed(1)} ms`);
    expect(outcome.totalBookmarks).toBeGreaterThan(0);
    expect(ms).toBeLessThan(150);
  });
});

describe('output cap', () => {
  /**
   * The cap narrows the output, never the scan, and the ranking has to be the
   * same as a full sort of the matches. The bounded-sort path is the one a broad
   * query takes, so it is compared against an explicitly sorted expectation.
   */
  const BROAD = buildIndex(perfTree(), 0);

  it('returns at most `limit` hits for a query that matches most of the library', () => {
    // `docs` matches every title except the `Mozilla project …` rows.
    for (const limit of [1, 8, 40]) {
      const outcome = searchIndex(BROAD, 'docs', { limit });
      expect(outcome.totalBookmarks).toBe(19_800);
      expect(outcome.bookmarks.length).toBe(limit);
    }
  });

  it('keeps the returned hits in descending score order', () => {
    const outcome = searchIndex(BROAD, 'docs', { limit: 40 });
    const scores = outcome.bookmarks.map((hit) => hit.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('returns the same rows a full sort would, cap applied', () => {
    const capped = searchIndex(BROAD, 'docs', { limit: 40 });
    // A limit above the match count takes the plain `sort` path inside
    // `keepBest`; comparing the two proves the bounded path is equivalent.
    const full = searchIndex(BROAD, 'docs', { limit: 20_001 });
    expect(full.bookmarks.length).toBe(19_800);
    expect(capped.bookmarks.map((hit) => hit.entry.id)).toEqual(
      full.bookmarks.slice(0, 40).map((hit) => hit.entry.id),
    );
  });

  it('stays empty rather than throwing for a degenerate limit', () => {
    expect(searchIndex(BROAD, 'docs', { limit: 0 }).bookmarks).toEqual([]);
    expect(searchIndex(BROAD, 'nothing-matches-this', { limit: 0 }).bookmarks).toEqual([]);
  });
});
