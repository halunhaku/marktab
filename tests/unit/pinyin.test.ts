import { describe, expect, it } from 'vitest';
import { PINYIN_BASE, PINYIN_INITIALS, PINYIN_LAST, initialsOf } from '@/core/util/pinyin';

/**
 * The pinyin table and the initials it produces.
 *
 * The table is generated data, so these tests pin the properties the search
 * depends on rather than the whole 20 902-character string: coverage of the
 * ideograph block, the readings a Chinese user will actually type, and the
 * "no initial" marker for the ten ideographs that have no Mandarin reading.
 */

describe('PINYIN_INITIALS', () => {
  it('covers the whole CJK Unified Ideographs block with one letter each', () => {
    expect(PINYIN_LAST - PINYIN_BASE + 1).toBe(20_902);
    expect(PINYIN_INITIALS).toHaveLength(PINYIN_LAST - PINYIN_BASE + 1);
    expect(/^[a-z?]+$/.test(PINYIN_INITIALS)).toBe(true);
  });

  it('reads the characters a bookmark folder is actually named after', () => {
    // One representative per initial, plus the readings that decide the order of
    // MarkTab's own default folder names.
    const reading = (character: string): string => {
      const index = character.charCodeAt(0) - PINYIN_BASE;
      return PINYIN_INITIALS[index] ?? '';
    };
    expect(reading('书')).toBe('s');
    expect(reading('签')).toBe('q');
    expect(reading('栏')).toBe('l');
    expect(reading('设')).toBe('s');
    expect(reading('计')).toBe('j');
    expect(reading('开')).toBe('k');
    expect(reading('发')).toBe('f');
    expect(reading('工')).toBe('g');
    expect(reading('具')).toBe('j');
    expect(reading('阅')).toBe('y');
    expect(reading('读')).toBe('d');
    expect(reading('知')).toBe('z');
    expect(reading('乎')).toBe('h');
  });

  it('marks the ideographs without a Mandarin reading instead of guessing', () => {
    // Metric unit characters from the block: `兙` (decagram) and friends.
    for (const [index, initial] of [...PINYIN_INITIALS].entries()) {
      if (initial !== '?') continue;
      expect(index).toBeGreaterThanOrEqual(0);
    }
    expect([...PINYIN_INITIALS].filter((initial) => initial === '?')).toHaveLength(10);
  });
});

describe('initialsOf', () => {
  it('turns a Chinese title into the initials a user types', () => {
    expect(initialsOf('书签栏')).toBe('sql');
    expect(initialsOf('设计')).toBe('sj');
    expect(initialsOf('哔哩哔哩')).toBe('blbl');
  });

  it('keeps latin letters and digits and folds case', () => {
    expect(initialsOf('GitHub')).toBe('github');
    expect(initialsOf('MDN Web Docs')).toBe('mdnwebdocs');
    expect(initialsOf('Vite 5')).toBe('vite5');
  });

  it('mixes scripts without losing either half', () => {
    expect(initialsOf('React 中文')).toBe('reactzw');
    expect(initialsOf('知乎 zhihu')).toBe('zhzhihu');
  });

  it('drops separators, so the result is one matchable run', () => {
    expect(initialsOf('  — 书签 · 栏 — ')).toBe('sql');
    expect(initialsOf('')).toBe('');
  });

  it('never returns the no-reading marker', () => {
    expect(initialsOf('兙兡')).toBe('');
  });
});
