import type { ChapterDocument } from './position-converter.core';

const MAX_CHAPTERS = 12;
const MAX_WEIGHT = 16 * 1024 * 1024;

export class ChapterDocumentCache {
  private readonly chapters = new Map<string, ChapterDocument>();
  private weight = 0;

  get(key: string): ChapterDocument | undefined {
    const chapter = this.chapters.get(key);
    if (chapter) {
      this.chapters.delete(key);
      this.chapters.set(key, chapter);
    }
    return chapter;
  }

  set(key: string, chapter: ChapterDocument): void {
    this.weight += chapter.weight - (this.chapters.get(key)?.weight ?? 0);
    this.chapters.delete(key);
    this.chapters.set(key, chapter);
    this.makeRoom(1);
  }

  makeRoom(newestToKeep = 0): void {
    for (const [oldest, { weight }] of this.chapters) {
      if (this.chapters.size <= newestToKeep || (this.chapters.size <= MAX_CHAPTERS && this.weight <= MAX_WEIGHT)) return;
      this.chapters.delete(oldest);
      this.weight -= weight;
    }
  }
}
