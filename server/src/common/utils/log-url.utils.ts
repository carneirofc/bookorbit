const SENSITIVE_QUERY_KEYS = new Set(['ticket', 'token', 't', 'code']);
const KOBO_DEVICE_TOKEN_SEGMENT = /(\/api(?:\/v1)?\/kobo\/)(?!(?:devices|settings|history)(?:[/?#]|$))[^/?#]+/i;

/**
 * Replaces the credentials a URL carries before it reaches a log line or an error body.
 * `ticket` grants stream access, `t`/`token` grant OPDS image access, `code` completes a sign-in and
 * a Kobo device's token is a segment of its path, so none of them may be written to disk where the
 * rest of the request line is already recorded.
 */
export function redactUrlCredentials(url: string): string {
  const [path, ...queryParts] = url.split('?');
  const redactedPath = path.replace(KOBO_DEVICE_TOKEN_SEGMENT, '$1[REDACTED]');
  if (queryParts.length === 0) return redactedPath;
  const query = queryParts.join('?');
  const redacted = query
    .split('&')
    .map((pair) => {
      const separator = pair.indexOf('=');
      if (separator === -1) return pair;
      const key = pair.slice(0, separator);
      return SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) ? `${key}=[REDACTED]` : pair;
    })
    .join('&');
  return `${redactedPath}?${redacted}`;
}
