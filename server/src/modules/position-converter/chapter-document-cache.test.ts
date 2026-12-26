import { ChapterDocumentCache } from './chapter-document-cache';
import { parseChapterDocument, type ChapterDocument } from './position-converter.core';

const ORDINARY_CHAPTER = parseChapterDocument('<html><body><p>Call me Ishmael.</p></body></html>');

function chapterWeighing(weight: number): ChapterDocument {
  return { ...ORDINARY_CHAPTER, weight };
}

function cacheOf(chapters: Record<string, ChapterDocument>): ChapterDocumentCache {
  const cache = new ChapterDocumentCache();
  for (const [key, chapter] of Object.entries(chapters)) cache.set(key, chapter);
  return cache;
}

describe('ChapterDocumentCache', () => {
  it('keeps the twelve most recently used ordinary chapters', () => {
    const cache = cacheOf(Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`chapter ${index}`, ORDINARY_CHAPTER])));

    cache.get('chapter 0');
    cache.set('chapter 12', ORDINARY_CHAPTER);

    expect(cache.get('chapter 0')).toBe(ORDINARY_CHAPTER);
    expect(cache.get('chapter 1')).toBeUndefined();
    expect(cache.get('chapter 12')).toBe(ORDINARY_CHAPTER);
  });

  it('drops older chapters once the parsed documents weigh too much together', () => {
    const heavy = chapterWeighing(10 * 1024 * 1024);
    const cache = cacheOf({ first: heavy, second: heavy });

    expect(cache.get('first')).toBeUndefined();
    expect(cache.get('second')).toBe(heavy);
  });

  it('keeps the newest chapter however heavy it is, so a book in one file is not parsed on every request', () => {
    const whole = chapterWeighing(100 * 1024 * 1024);

    expect(cacheOf({ first: ORDINARY_CHAPTER, whole }).get('whole')).toBe(whole);
  });

  it('lets go of a chapter over the limit before the next one is parsed beside it', () => {
    const cache = cacheOf({ ordinary: ORDINARY_CHAPTER, whole: chapterWeighing(100 * 1024 * 1024) });

    cache.makeRoom();

    expect(cache.get('whole')).toBeUndefined();
  });

  it('keeps chapters within the limit when making room', () => {
    const cache = cacheOf({ first: ORDINARY_CHAPTER, second: chapterWeighing(8 * 1024 * 1024) });

    cache.makeRoom();

    expect(cache.get('first')).toBe(ORDINARY_CHAPTER);
  });

  it('does not count a chapter twice when it is stored again', () => {
    const chapter = chapterWeighing(6 * 1024 * 1024);
    const cache = cacheOf({ first: chapter, second: chapter });

    cache.set('second', chapter);

    expect(cache.get('first')).toBe(chapter);
  });

  it('weighs a chapter by its tags as well as its length', () => {
    const text = parseChapterDocument(`<html><body>${'word '.repeat(1_000)}</body></html>`);
    const tagged = parseChapterDocument(`<html><body>${'a<b/>'.repeat(1_000)}</body></html>`);

    expect(tagged.weight).toBeGreaterThan(text.weight * 10);
  });
});
