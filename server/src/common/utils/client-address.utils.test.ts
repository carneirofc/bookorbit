import { clientAddressKey } from './client-address.utils';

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
