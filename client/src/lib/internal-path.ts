/**
 * The in-app path a `redirect` value names, or `/` for anything else. The value arrives in the URL,
 * so a link can put another site there.
 */
export function internalPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/'
  try {
    // The parser drops tabs and newlines and reads `\` as `/`, as the browser does when it navigates.
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin || url.pathname.startsWith('//')) return '/'
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return '/'
  }
}
