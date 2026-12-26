import Fastify, { type InjectOptions } from 'fastify';

import { registerSameOriginGuard } from './same-origin.utils';

const APP_ORIGIN = 'https://books.example.com';
const CLIENT_ORIGIN = 'https://reader.example.com';
const SIBLING_ORIGIN = 'https://portal.example.com';
const SESSION_COOKIE = 'access_token=admin-session';

async function statusOf(options: InjectOptions) {
  const app = Fastify({ logger: false, trustProxy: 'loopback' });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => done(null, body));
  registerSameOriginGuard(app, [APP_ORIGIN, CLIENT_ORIGIN]);
  app.route({ method: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'], url: '/users', handler: () => ({ reached: true }) });
  try {
    const response = await app.inject({
      url: '/users',
      ...options,
      headers: { host: 'books.example.com', cookie: SESSION_COOKIE, ...options.headers },
    });
    return response.statusCode;
  } finally {
    await app.close();
  }
}

describe('registerSameOriginGuard', () => {
  it('refuses a form that a page on a sibling subdomain posts with the session cookie', async () => {
    const headers = { origin: SIBLING_ORIGIN, 'sec-fetch-site': 'same-site', 'content-type': 'application/x-www-form-urlencoded' };
    expect(await statusOf({ method: 'POST', headers, payload: 'username=evil' })).toBe(403);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('refuses %s from another site', async (method) => {
    expect(await statusOf({ method, headers: { origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' } })).toBe(403);
  });

  it.each([
    ['a sibling origin', SIBLING_ORIGIN],
    ['a sandboxed page', 'null'],
    ['the app host with another port', 'https://books.example.com:8443'],
  ])('refuses %s from a browser that does not say which site a request comes from', async (_page, origin) => {
    expect(await statusOf({ method: 'POST', headers: { origin } })).toBe(403);
  });

  it('does not take an HTTP password the browser attached by itself for proof of who sent the request', async () => {
    const headers = { origin: SIBLING_ORIGIN, 'sec-fetch-site': 'same-site', authorization: 'Basic cmVhZGVyOnNlY3JldA==' };
    expect(await statusOf({ method: 'POST', headers })).toBe(403);
  });

  it.each<[string, Record<string, string>]>([
    ['the web client', { origin: APP_ORIGIN, 'sec-fetch-site': 'same-origin' }],
    ['the web client reached through an address other than APP_URL', { host: '192.168.1.10:3000', origin: 'http://192.168.1.10:3000' }],
    ['the web client behind a proxy that renames the host', { host: 'bookorbit:3000', 'x-forwarded-host': 'books.lan', origin: 'http://books.lan' }],
    ['the web client behind a proxy that hides the host', { host: 'bookorbit:3000', origin: APP_ORIGIN }],
    ['a separately hosted web client named by CLIENT_URL', { origin: CLIENT_ORIGIN, 'sec-fetch-site': 'same-site' }],
    ['a request the person started in the browser itself', { 'sec-fetch-site': 'none' }],
    ['a native app, an e-reader or an identity provider, which send neither header', {}],
    ['a client with a session token of its own', { origin: SIBLING_ORIGIN, 'sec-fetch-site': 'same-site', authorization: 'Bearer token' }],
    ['a client with an API key', { origin: SIBLING_ORIGIN, 'sec-fetch-site': 'same-site', 'x-api-key': 'bok_key' }],
  ])('lets %s change things', async (_client, headers) => {
    expect(await statusOf({ method: 'POST', headers })).toBe(200);
  });

  it.each(['GET', 'HEAD', 'OPTIONS'] as const)('leaves %s from another site alone, so links keep working', async (method) => {
    expect(await statusOf({ method, headers: { 'sec-fetch-site': 'cross-site' } })).toBe(200);
  });
});
