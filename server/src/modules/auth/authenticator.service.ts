import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthenticationMethod } from '@bookorbit/types';
import type { Socket } from 'socket.io';

import { apiKeyCredentialOf, type RequestUser } from '../../common/types/request-user';
import { resolveClientAddress } from '../../common/utils/client-address.utils';
import { isPublicDemoVisitor } from '../../common/utils/public-demo';
import { SocketSessionWatch, type SocketAccessCheck, type SocketSession } from '../../common/utils/ws-session-watch';
import { authConfig } from '../../config/config';
import { ApiKeyAuthenticator } from '../api-key/api-key.authenticator';
import { isApiKeyShaped } from '../api-key/api-key-token';
import { AuthService } from './auth.service';

export interface AccessTokenPayload {
  sub: number;
  ver: number;
  sid?: number;
  amr?: AuthenticationMethod;
}

/**
 * The one place a raw credential becomes a `RequestUser`. HTTP requests (through `JwtAuthGuard` and
 * `JwtStrategy`) and every socket gateway handshake go through it, so a session or key revoked
 * anywhere is refused everywhere.
 */
@Injectable()
export class AuthenticatorService {
  private readonly socketSessions = new SocketSessionWatch();

  constructor(
    private readonly jwtService: JwtService,
    private readonly authService: AuthService,
    private readonly apiKeys: ApiKeyAuthenticator,
    @Inject(authConfig.KEY) private readonly auth: Pick<ConfigType<typeof authConfig>, 'publicDemo' | 'trustProxy'>,
  ) {}

  authenticateApiKey(token: string, address: string | null): Promise<RequestUser> {
    return this.apiKeys.authenticate(token, address);
  }

  /**
   * Verification failures surface as jsonwebtoken's own errors (`TokenExpiredError` and friends),
   * which `rejectSocketConnection` recognises by name, so a sleeping tab knows to re-authenticate.
   */
  async authenticateAccessToken(token: string): Promise<RequestUser> {
    return this.authenticatePayload(this.verifyAccessToken(token));
  }

  /** A verified access token's claims, checked against the live session and user. */
  async authenticatePayload(payload: AccessTokenPayload): Promise<RequestUser> {
    const user = await this.authService.validateSessionUser(payload.sub, payload.ver, payload.amr ?? 'legacy', payload.sid);
    if (!user) throw new UnauthorizedException('User not found or token revoked');
    return user;
  }

  /**
   * The socket is closed again, as if its handshake had been refused, once the session or key ends,
   * the account's access changes, or `stillAllowed` says no.
   */
  async authenticateSocket(client: Socket, stillAllowed?: SocketAccessCheck): Promise<RequestUser> {
    const token: unknown = client.handshake.auth?.token;
    if (typeof token !== 'string' || token.length === 0) throw new UnauthorizedException('No token provided');
    const { address, headers } = client.handshake;
    const { user, session } = isApiKeyShaped(token)
      ? await this.openApiKeySession(token, resolveClientAddress(address, headers, this.auth.trustProxy) || null)
      : await this.openTokenSession(token);
    // A public demo visitor works over HTTP alone. A refusal, not an auth failure, so the client does not retry.
    if (isPublicDemoVisitor(this.auth, user)) throw new ForbiddenException('Not available in the public demo');
    this.socketSessions.add(client, user, session, stillAllowed);
    return user;
  }

  private verifyAccessToken(token: string): AccessTokenPayload {
    return this.jwtService.verify<AccessTokenPayload>(token, { algorithms: ['HS256'] });
  }

  private async openTokenSession(token: string): Promise<{ user: RequestUser; session: SocketSession }> {
    const { sub, ver, sid, amr } = this.verifyAccessToken(token);
    const resolveUser = () => this.authenticatePayload({ sub, ver, sid, amr });
    return { user: await resolveUser(), session: { key: `session:${sid}:${sub}:${ver}:${amr}`, resolveUser } };
  }

  private async openApiKeySession(token: string, address: string | null): Promise<{ user: RequestUser; session: SocketSession }> {
    const user = await this.authenticateApiKey(token, address);
    const keyId = apiKeyCredentialOf(user)?.keyId;
    const resolveUser = async () => {
      const actor = keyId === undefined ? null : await this.apiKeys.actorForStoredKey(keyId, user.id);
      if (!actor) throw new UnauthorizedException('API key no longer valid');
      return actor;
    };
    return { user, session: { key: `api-key:${keyId}`, resolveUser } };
  }
}
