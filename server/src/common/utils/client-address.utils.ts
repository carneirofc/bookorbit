import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';

import proxyAddr from '@fastify/proxy-addr';

const MAX_KEY_LENGTH = 128;

/** The key under which failed attempts from one client address are counted. */
export function clientAddressKey(address: string | null | undefined): string {
  const ip = address?.trim().slice(0, MAX_KEY_LENGTH) || 'unknown';
  return isIPv6(ip) ? ipv6Network(ip) : ip;
}

/** The /64, because one IPv6 client usually holds all of it. IPv4 written as IPv6 has no network part and stays whole. */
function ipv6Network(ip: string): string {
  const [head, tail] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const zeros = Array<string>(tail ? 8 - head.length - tail.length : 0).fill('0');
  const network = [...head, ...zeros, ...(tail ?? [])].slice(0, 4).map((group) => parseInt(group, 16));
  return network.some((group) => group !== 0) ? network.map((group) => group.toString(16)).join(':') : ip;
}

/**
 * What `request.ip` is for an HTTP request, for connections Fastify does not see, such as sockets. Uses
 * the library Fastify uses, so a forwarded address counts only when it comes from a trusted proxy.
 */
export function resolveClientAddress(peer: string, headers: IncomingHttpHeaders, trustProxy: string | boolean): string {
  if (!trustProxy) return peer;
  const isTrusted = trustProxy === true ? () => true : proxyAddr.compile(trustProxy.split(',').map((range) => range.trim()));
  return proxyAddr({ headers, socket: { remoteAddress: peer } } as IncomingMessage, isTrusted);
}
