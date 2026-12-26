export const MAX_CACHED_CLIPS = 600_000;

export function entriesPastBudget<Kept extends { lastAccessed: number }>(
  kept: Iterable<Kept>,
  weightOf: (entry: Kept) => number,
  budget: number,
): Kept[] {
  let weight = 0;
  return [...kept]
    .sort((a, b) => b.lastAccessed - a.lastAccessed)
    .filter((entry) => {
      weight += weightOf(entry);
      return weight > budget;
    });
}
