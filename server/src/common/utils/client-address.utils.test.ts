import Fastify from 'fastify';

import { parseTrustProxy } from './bootstrap.utils';
import { clientAddressKey, resolveClientAddress } from './client-address.utils';

describe('clientAddressKey', () => {
  it('counts an IPv6 /64 as one address, however it is written, since one client can use all of it', () => {
    const key = clientAddressKey('2001:db8:1:2::1');
    expect(clientAddressKey('2001:DB8:1:2:aaaa:bbbb:cccc:dddd')).toBe(key);
    expect(clientAddressKey('2001:0db8:0001:0002::ffff')).toBe(key);
    expect(clientAddressKey('2001:db8:1:3::1')).not.toBe(key);
  });

  it.each([
    ['1.1.1.1', '1.1.1.2'],
    ['::ffff:1.1.1.1', '::ffff:2.2.2.2'],
    ['::ffff:101:101', '::ffff:202:202'],
  ])('keeps IPv4 clients apart: %s and %s', (one, other) => {
    expect(clientAddressKey(one)).not.toBe(clientAddressKey(other));
  });

  it.each([null, undefined, '', '  '])('gives requests without a known address one shared key: %j', (address) => {
    expect(clientAddressKey(address)).toBe('unknown');
  });

  it('bounds the length of whatever a trusted proxy passes on', () => {
    expect(clientAddressKey('x'.repeat(5000))).toHaveLength(128);
  });
});

describe('resolveClientAddress', () => {
  const forwarded = [undefined, '203.0.113.7', '1.2.3.4, 203.0.113.7', '1.2.3.4, 10.0.0.5', '2001:db8::7', 'not-an-address', ' , '];
  const peers = ['127.0.0.1', '::ffff:172.18.0.2', '198.51.100.9', '2001:db8::1'];

  it.each([undefined, 'true', 'false', '198.51.100.0/24, loopback'])('answers what request.ip answers with TRUST_PROXY=%s', async (setting) => {
    const trustProxy = parseTrustProxy(setting);
    const app = Fastify({ trustProxy });
    app.get('/', (request) => ({ ip: request.ip }));
    for (const remoteAddress of peers) {
      for (const header of forwarded) {
        const headers = header === undefined ? {} : { 'x-forwarded-for': header };
        const { ip } = (await app.inject({ url: '/', remoteAddress, headers })).json<{ ip: string }>();
        expect(resolveClientAddress(remoteAddress, headers, trustProxy), `${remoteAddress} ${header}`).toBe(ip);
      }
    }
    await app.close();
  });

  it('names the visitor behind the tunnel and its proxy, not either of them or an address the visitor wrote', () => {
    const headers = { 'x-forwarded-for': '10.0.0.1, 198.51.100.77, 203.0.113.9, 10.0.0.3' };
    expect(resolveClientAddress('10.0.0.2', headers, '10.0.0.0/8')).toBe('203.0.113.9');
    expect(resolveClientAddress('10.0.0.2', headers, parseTrustProxy(undefined))).toBe('203.0.113.9');
  });
});
