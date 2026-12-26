const MAX_CACHED_CLIPS = 600_000;

export function playlistsPastBudget<Kept extends { lastAccessed: number }>(kept: Iterable<Kept>, clipsOf: (entry: Kept) => number): Kept[] {
  let clips = 0;
  return [...kept]
    .sort((a, b) => b.lastAccessed - a.lastAccessed)
    .filter((entry) => {
      clips += clipsOf(entry);
      return clips > MAX_CACHED_CLIPS;
    });
}
