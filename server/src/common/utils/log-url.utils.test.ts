import { describe, expect, it } from 'vitest';

import { redactUrlCredentials } from './log-url.utils';

describe('redactUrlCredentials', () => {
  it('leaves a url without a query string untouched', () => {
    expect(redactUrlCredentials('/api/v1/books/12/stream')).toBe('/api/v1/books/12/stream');
  });

  it('redacts a stream ticket', () => {
    expect(redactUrlCredentials('/api/v1/books/12/stream?ticket=eyJhbGciOi.signed.value')).toBe('/api/v1/books/12/stream?ticket=[REDACTED]');
  });

  it('redacts opds image tokens and keeps other parameters', () => {
    expect(redactUrlCredentials('/api/v1/opds/9/cover?t=9.abcdef&width=300')).toBe('/api/v1/opds/9/cover?t=[REDACTED]&width=300');
  });

  it('matches sensitive keys case insensitively', () => {
    expect(redactUrlCredentials('/stream?Ticket=secret')).toBe('/stream?Ticket=[REDACTED]');
  });

  it.each([
    ['/api/v1/kobo/9f2c4d/v1/library/sync?Filter=ALL', '/api/v1/kobo/[REDACTED]/v1/library/sync?Filter=ALL'],
    ['/api/v1/kobo/9f2c4d', '/api/v1/kobo/[REDACTED]'],
    ['/api/v1/kobo/9f2c4d?ticket=abc', '/api/v1/kobo/[REDACTED]?ticket=[REDACTED]'],
    ['/api/v1/kobo/devices-9f2c4d/v1/initialization', '/api/v1/kobo/[REDACTED]/v1/initialization'],
    ['/api/kobo/9f2c4d/v1/initialization', '/api/kobo/[REDACTED]/v1/initialization'],
    ['/API/V1/KOBO/9f2c4d/v1/initialization', '/API/V1/KOBO/[REDACTED]/v1/initialization'],
    ['https://storeapi.kobo.com/api/v1/kobo/9f2c4d/v1', 'https://storeapi.kobo.com/api/v1/kobo/[REDACTED]/v1'],
  ])('redacts the device token in the path of %s', (url, expected) => {
    expect(redactUrlCredentials(url)).toBe(expected);
  });

  it.each(['/api/v1/kobo/devices', '/api/v1/kobo/devices/4/books/7/delivery', '/api/v1/kobo/settings?x=1', '/api/v1/kobo/history'])(
    'keeps the Kobo route %s, which carries no token',
    (url) => {
      expect(redactUrlCredentials(url)).toBe(url);
    },
  );

  it('redacts the authorization code of a sign-in callback', () => {
    expect(redactUrlCredentials('/oauth2-callback?code=abc&state=xyz')).toBe('/oauth2-callback?code=[REDACTED]&state=xyz');
  });

  it('leaves valueless and unrelated parameters alone', () => {
    expect(redactUrlCredentials('/api/v1/books?flag&page=2')).toBe('/api/v1/books?flag&page=2');
  });
});
