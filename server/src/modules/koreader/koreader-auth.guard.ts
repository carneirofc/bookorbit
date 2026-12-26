import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { Permission } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { PermissionService } from '../../common/services/permission.service';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { checkPassword } from '../../common/utils/password-check.utils';
import { AuthService } from '../auth/auth.service';
import { KoreaderAuthFailureLimiter } from './koreader-auth-failure-limiter';
import { KoreaderRepository } from './koreader.repository';

const MD5_HEX = /^[0-9a-f]{32}$/i;
// 32 non-hex ASCII bytes: matches a real MD5 hex digest in length so timingSafeEqual runs,
// while never matching any hex string or MD5 output.
const DUMMY_MD5_HASH = '_'.repeat(32);

function hexTimingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

@Injectable()
export class KoreaderAuthGuard implements CanActivate {
  private readonly logger = new Logger(KoreaderAuthGuard.name);

  constructor(
    private readonly repo: KoreaderRepository,
    private readonly authService: AuthService,
    private readonly permissionService: PermissionService,
    private readonly failureLimiter: KoreaderAuthFailureLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply | undefined>();
    const rawUsername = request.headers['x-auth-user'];
    const rawKey = request.headers['x-auth-key'];
    const username = typeof rawUsername === 'string' ? rawUsername : undefined;
    const key = typeof rawKey === 'string' ? rawKey : undefined;

    if (!username || !key) {
      throw new UnauthorizedException('Missing KOReader credentials');
    }

    const clientIp = request.ip ?? null;
    const koreaderUser = await this.failureLimiter.inTurn(clientIp, async () => {
      this.assertNotBlocked(clientIp, username, reply);
      const found = await this.repo.findKoreaderUserByUsername(username);
      const isValid = found ? await this.verifyPassword(key, found.passwordHash, found.passwordMd5) : this.verifyUnknownUser(key);
      if (found && isValid) {
        this.failureLimiter.recordSuccess(clientIp, username);
        return found;
      }
      this.failureLimiter.recordFailure(clientIp, username);
      this.logger.warn(
        `[koreader.auth] [fail] username="${sanitizeLogValue(username)}" ip="${sanitizeLogValue(clientIp ?? 'unknown')}" reason=${found ? 'invalid_credentials' : 'unknown_user'} - KOReader authentication failed`,
      );
      throw new UnauthorizedException('Invalid credentials');
    });

    // Checked only after credential verification so unauthenticated callers cannot probe which
    // usernames exist or have sync disabled.
    if (!koreaderUser.syncEnabled) {
      throw new ForbiddenException('Sync is disabled');
    }

    const user = await this.authService.findActingUser(koreaderUser.userId);
    if (!user) {
      throw new UnauthorizedException('Account not found or disabled');
    }

    if (!this.permissionService.userHas(user, Permission.KoreaderSync)) {
      throw new UnauthorizedException('KOReader sync permission revoked');
    }

    const requestRecord = request as unknown as Record<string, unknown>;
    requestRecord.koreaderUserId = koreaderUser.userId;
    requestRecord.user = user satisfies RequestUser;

    return true;
  }

  private assertNotBlocked(clientIp: string | null, username: string, reply: FastifyReply | undefined): void {
    const retryAfterSeconds = this.failureLimiter.blockedRetryAfterSeconds(clientIp, username);
    if (retryAfterSeconds === null) return;
    reply?.header?.('Retry-After', String(retryAfterSeconds));
    throw new HttpException({ message: 'Too many failed KOReader authentication attempts', retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }

  private async verifyPassword(incoming: string, bcryptHash: string, md5Hash: string | null): Promise<boolean> {
    // Every current credential stores passwordMd5 alongside passwordHash. Verifying against it
    // covers both pre-hashed keys (md5(password), sent by KOReader) and plaintext passwords
    // (including 32-hex passwords) without burning ~250 ms of event-loop CPU in bcryptjs on wrong
    // guesses. Only legacy rows without passwordMd5 fall back to bcrypt.
    if (md5Hash) {
      return this.matchesMd5(incoming, md5Hash);
    }

    return checkPassword(incoming, bcryptHash);
  }

  private verifyUnknownUser(incoming: string): false {
    this.matchesMd5(incoming, DUMMY_MD5_HASH);
    return false;
  }

  private matchesMd5(incoming: string, md5Hash: string): boolean {
    const expectedHex = md5Hash.toLowerCase();
    if (MD5_HEX.test(incoming) && hexTimingSafeEqual(incoming.toLowerCase(), expectedHex)) {
      return true;
    }

    const incomingMd5 = createHash('md5').update(incoming).digest('hex');
    return hexTimingSafeEqual(incomingMd5, expectedHex);
  }
}
