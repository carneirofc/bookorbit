import { Logger } from '@nestjs/common';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { sanitizeLogValue } from './log-sanitize.utils';
import { redactUrlCredentials } from './log-url.utils';

type BrowserRequest = Pick<FastifyRequest, 'headers' | 'host' | 'method'>;

const READING_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
const OWN_PAGE_SITES: ReadonlySet<string> = new Set(['same-origin', 'none']);
const BEARER_SCHEME = /^Bearer\s/i;

const logger = new Logger('SameOriginGuard');

function carriesCredentialNoBrowserAddsItself({ headers }: BrowserRequest): boolean {
  return headers['x-api-key'] !== undefined || BEARER_SCHEME.test(headers.authorization ?? '');
}

function isSameHost(origin: string, host: string): boolean {
  return URL.canParse(origin) && new URL(origin).host === host;
}

function comesFromOwnPage({ headers, host }: BrowserRequest, trustedOrigins: readonly string[]): boolean {
  const { origin, 'sec-fetch-site': site } = headers;
  if (origin !== undefined && trustedOrigins.includes(origin)) return true;
  if (site !== undefined) return OWN_PAGE_SITES.has(site);
  return origin === undefined || isSameHost(origin, host);
}

export function registerSameOriginGuard(fastify: FastifyInstance, trustedOrigins: readonly string[]): void {
  fastify.addHook('onRequest', (request, reply, done) => {
    if (READING_METHODS.has(request.method) || carriesCredentialNoBrowserAddsItself(request) || comesFromOwnPage(request, trustedOrigins)) {
      done();
      return;
    }
    logger.warn(
      `[http.same_origin] [fail] method=${request.method} path="${sanitizeLogValue(redactUrlCredentials(request.url))}" origin="${sanitizeLogValue(request.headers.origin ?? 'none')}" ip=${request.ip} errorClass=ForbiddenException error="cross-origin request refused" - request refused`,
    );
    void reply.code(403).send({ statusCode: 403, message: 'Cross-origin request refused' });
  });
}
