import Fastify from 'fastify';

import { PERMISSIONS_POLICY, registerBrowserPolicyHeaders } from './browser-policy.utils';

async function headersFor(forwardedProto?: string) {
  const app = Fastify({ logger: false, trustProxy: true });
  registerBrowserPolicyHeaders(app);
  app.get('/ping', () => 'pong');
  try {
    const response = await app.inject({ method: 'GET', url: '/ping', headers: forwardedProto ? { 'x-forwarded-proto': forwardedProto } : {} });
    return response.headers;
  } finally {
    await app.close();
  }
}

describe('registerBrowserPolicyHeaders', () => {
  it('turns off device access on every response', async () => {
    expect((await headersFor())['permissions-policy']).toBe(PERMISSIONS_POLICY);
    expect(PERMISSIONS_POLICY).toContain('camera=(), microphone=(), geolocation=()');
    // Chromium does not know this one and logs an error for it on every page.
    expect(PERMISSIONS_POLICY).not.toContain('bluetooth');
  });

  it('isolates the window from its opener over HTTPS only', async () => {
    expect((await headersFor('https'))['cross-origin-opener-policy']).toBe('same-origin');
    expect((await headersFor())['cross-origin-opener-policy']).toBeUndefined();
  });
});
