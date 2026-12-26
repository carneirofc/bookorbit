import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OidcTokenClientService } from './oidc-token-client.service';

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
}

describe('OidcTokenClientService against a provider that redirects', () => {
  const service = new OidcTokenClientService({ get: vi.fn() } as never);
  let provider: Server;
  let elsewhere: Server;
  let providerUrl: string;
  let requestsElsewhere: number;

  beforeEach(async () => {
    requestsElsewhere = 0;
    elsewhere = createServer((_request, response) => {
      requestsElsewhere += 1;
      response.setHeader('Content-Type', 'application/json').end('{"access_token":"a","id_token":"i","sub":"someone-else"}');
    });
    const elsewhereUrl = await listen(elsewhere);
    provider = createServer((_request, response) => {
      response.writeHead(307, { Location: elsewhereUrl }).end();
    });
    providerUrl = await listen(provider);
  });

  afterEach(() => {
    provider.close();
    elsewhere.close();
  });

  it('does not hand the sign-in code and client secret to another address', async () => {
    const exchange = service.exchangeCode({
      code: 'code',
      codeVerifier: 'verifier',
      redirectUri: 'https://app.example.com/callback',
      tokenEndpoint: `${providerUrl}/token`,
      clientId: 'client',
      clientSecret: 'secret',
    });
    await expect(exchange).rejects.toThrow();
    expect(requestsElsewhere).toBe(0);
  });

  it('does not take the profile of a user from another address', async () => {
    await expect(service.fetchUserInfo(`${providerUrl}/userinfo`, 'access-token')).rejects.toThrow('Failed to fetch OIDC userinfo');
    expect(requestsElsewhere).toBe(0);
  });
});
