import { createHmac, timingSafeEqual } from 'crypto';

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
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { Permission } from '@bookorbit/types';
import type { ContentFilterRules } from '@bookorbit/types';
import { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { OpdsAuthFailureLimiter } from './opds-auth-failure-limiter';
import { OpdsUserService } from './opds-user.service';
import { AuthService } from '../auth/auth.service';

export interface OpdsRequestUser {
  opdsUserId: number;
  userId: number;
  username: string;
  sortOrder: 'recent' | 'title_asc' | 'title_desc' | 'author_asc' | 'author_desc' | 'series_asc' | 'series_desc';
  readAloudDelivery?: 'original' | 'audioless_epub' | null;
  isSuperuser: boolean;
  coverToken: string;
  contentFilters: ContentFilterRules;
}

type CoverTokenOwner = Pick<RequestUser, 'id' | 'tokenVersion'>;

const COVER_TOKEN_PATTERN = /^(\d{1,10})\.[0-9a-f]{32}$/;
const MAX_USER_ID = 2_147_483_647;

/** Signs the token version as well, so signing out everywhere or a new password ends the cover links handed out before it. */
export function createCoverToken({ id, tokenVersion }: CoverTokenOwner, secret: string): string {
  const sig = createHmac('sha256', secret).update(`${id}.${tokenVersion}`).digest('hex').slice(0, 32);
  return `${id}.${sig}`;
}

function stripQuery(url: string): string {
  const queryIndex = url.indexOf('?');
  if (queryIndex === -1) return url;
  return url.slice(0, queryIndex);
}

function isTokenImagePath(requestPath: string): boolean {
  return /(?:^|\/)(?:api\/v1\/)?opds\/\d+\/(cover|thumbnail)$/.test(requestPath.replace(/^\//, ''));
}

function claimedUserId(token: string): number | null {
  const userId = Number(COVER_TOKEN_PATTERN.exec(token)?.[1] ?? 0);
  return userId > 0 && userId <= MAX_USER_ID ? userId : null;
}

function isCoverTokenOf(owner: CoverTokenOwner, token: string, secret: string): boolean {
  const tokenBuffer = Buffer.from(token);
  const expectedBuffer = Buffer.from(createCoverToken(owner, secret));
  return tokenBuffer.length === expectedBuffer.length && timingSafeEqual(tokenBuffer, expectedBuffer);
}

@Injectable()
export class OpdsAuthGuard implements CanActivate {
  private readonly logger = new Logger(OpdsAuthGuard.name);

  constructor(
    private readonly opdsUserService: OpdsUserService,
    private readonly authService: AuthService,
    private readonly permissionService: PermissionService,
    private readonly config: ConfigService,
    private readonly failureLimiter: OpdsAuthFailureLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const reply = context.switchToHttp().getResponse<FastifyReply>();

    const tokenQuery = (request.query as Record<string, string | string[] | undefined>).t;
    const tokenParam = Array.isArray(tokenQuery) ? tokenQuery[0] : tokenQuery;
    if (tokenParam) {
      const requestPath = stripQuery(request.url ?? '');
      if (!isTokenImagePath(requestPath)) {
        reply.header('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
        throw new UnauthorizedException('Basic authentication required');
      }

      const secret = this.config.get<string>('auth.jwtSecret')!;
      const userId = claimedUserId(tokenParam);
      const fullUser = userId === null ? null : await this.authService.findActingUser(userId);
      if (!fullUser || !isCoverTokenOf(fullUser, tokenParam, secret)) throw new UnauthorizedException('Invalid token');
      if (!this.permissionService.userHas(fullUser, Permission.OpdsAccess)) throw new ForbiddenException('OPDS access revoked');

      (request as unknown as Record<string, unknown>).opdsUser = {
        opdsUserId: 0,
        userId: fullUser.id,
        username: fullUser.username,
        sortOrder: 'recent',
        isSuperuser: fullUser.isSuperuser,
        coverToken: tokenParam,
        contentFilters: fullUser.contentFilters,
      } satisfies OpdsRequestUser;

      return true;
    }

    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Basic ')) {
      reply.header('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
      throw new UnauthorizedException('Basic authentication required');
    }

    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString();
    const colonIndex = decoded.indexOf(':');
    if (colonIndex === -1) {
      reply.header('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
      throw new UnauthorizedException('Invalid credentials');
    }

    const username = decoded.slice(0, colonIndex);
    const password = decoded.slice(colonIndex + 1);

    const clientIp = request.ip ?? null;
    const result = await this.failureLimiter.inTurn(clientIp, async () => {
      this.assertNotBlocked(clientIp, username, reply);
      const valid = await this.opdsUserService.validateCredentials(username, password);
      if (valid) this.failureLimiter.recordSuccess(clientIp, username);
      else this.failureLimiter.recordFailure(clientIp, username);
      return valid;
    });
    if (!result) {
      this.logger.warn(
        `[opds.auth] [fail] username="${sanitizeLogValue(username)}" ip="${sanitizeLogValue(clientIp ?? 'unknown')}" reason=invalid_credentials - OPDS authentication failed`,
      );
      reply.header('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!result.parentUser.active) {
      throw new UnauthorizedException('Account is disabled');
    }

    const fullUser = await this.authService.findActingUser(result.parentUser.id);
    if (!fullUser) {
      throw new UnauthorizedException('Account not found');
    }

    if (!this.permissionService.userHas(fullUser, Permission.OpdsAccess)) {
      throw new ForbiddenException('OPDS access revoked');
    }

    const secret = this.config.get<string>('auth.jwtSecret')!;

    (request as unknown as Record<string, unknown>).opdsUser = {
      opdsUserId: result.opdsUser.id,
      userId: result.parentUser.id,
      username: result.opdsUser.username,
      sortOrder: result.opdsUser.sortOrder,
      readAloudDelivery: result.opdsUser.readAloudDelivery,
      isSuperuser: fullUser.isSuperuser,
      coverToken: createCoverToken(fullUser, secret),
      contentFilters: fullUser.contentFilters,
    } satisfies OpdsRequestUser;

    return true;
  }

  private assertNotBlocked(clientIp: string | null, username: string, reply: FastifyReply): void {
    const retryAfterSeconds = this.failureLimiter.blockedRetryAfterSeconds(clientIp, username);
    if (retryAfterSeconds === null) return;
    reply.header('Retry-After', String(retryAfterSeconds));
    throw new HttpException({ message: 'Too many failed OPDS authentication attempts', retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }
}
