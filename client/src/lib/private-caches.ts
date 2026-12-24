/** Caches in which the service worker once kept an account's covers. It no longer stores any, but old ones may remain. */
export const PRIVATE_CACHE_NAMES = ['book-covers', 'book-thumbnails'] as const

/** Without this, the next person on a shared browser is served covers from libraries they cannot open. */
export async function clearPrivateCaches(): Promise<void> {
  if (typeof caches === 'undefined') return
  await Promise.allSettled(PRIVATE_CACHE_NAMES.map((name) => caches.delete(name)))
}
