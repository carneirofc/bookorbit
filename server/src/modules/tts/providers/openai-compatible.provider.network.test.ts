import { createServer, type RequestListener, type Server } from 'http';
import type { AddressInfo } from 'net';

import { forgetDispatchers } from '../../../common/utils/safe-fetch';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';

const MIB = 1024 * 1024;

describe('OpenAiCompatibleProvider on the network', () => {
  const servers: Server[] = [];

  async function listen(handler: RequestListener): Promise<string> {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  }

  function providerAt(baseUrl: string): OpenAiCompatibleProvider {
    return new OpenAiCompatibleProvider({ providerId: '1', providerName: 'Test Provider', baseUrl, apiKey: 'secret' });
  }

  afterEach(async () => {
    forgetDispatchers();
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve).closeAllConnections())));
  });

  it('reaches a provider on a private address', async () => {
    const baseUrl = await listen((_request, response) => response.end('audio'));

    await expect(providerAt(baseUrl).synthesize('hello', 'alloy', 1, 'mp3')).resolves.toEqual(Buffer.from('audio'));
  });

  it('follows no redirect, so neither the text nor the key reaches another host', async () => {
    const reached = vi.fn<RequestListener>((_request, response) => response.end('[]'));
    const otherHost = await listen(reached);
    const provider = providerAt(await listen((_request, response) => response.writeHead(307, { location: otherHost }).end()));

    await expect(provider.synthesize('hello', 'alloy', 1, 'mp3')).rejects.toThrow('redirect');
    await expect(provider.synthesizeCaptioned('hello', 'alloy', 1, 'mp3')).rejects.toThrow('redirect');
    await expect(provider.listVoices()).rejects.toThrow('redirect');
    await expect(provider.discoverVoicesLive()).rejects.toThrow('redirect');
    await expect(provider.testConnection()).resolves.toMatchObject({ connected: false });
    expect(reached).not.toHaveBeenCalled();
  });

  it('stops reading a reply that grows past its limit', async () => {
    const provider = providerAt(
      await listen((_request, response) => {
        const send = () => {
          while (response.write(Buffer.alloc(MIB)));
        };
        response.on('drain', send);
        send();
      }),
    );

    await expect(provider.synthesize('hello', 'alloy', 1, 'mp3')).rejects.toThrow(`larger than the ${64 * MIB} byte limit`);
    await expect(provider.synthesizeCaptioned('hello', 'alloy', 1, 'mp3')).rejects.toThrow(`larger than the ${24 * MIB} byte limit`);
    await expect(provider.discoverVoicesLive()).rejects.toThrow(`larger than the ${8 * MIB} byte limit`);
  });

  it('refuses the cloud metadata address', async () => {
    await expect(providerAt('http://169.254.169.254/v1').listVoices()).rejects.toThrow(/link-local|metadata/i);
  });
});
