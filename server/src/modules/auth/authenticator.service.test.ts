import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { SOCKET_RECHECK_INTERVAL_MS } from '../../common/utils/ws-session-watch';
import { AuthenticatorService } from './authenticator.service';

const SECRET = 'authenticator-test-secret';

function makeAuthenticator(publicDemo = false, trustProxy: string | boolean = 'loopback,linklocal,uniquelocal') {
  const jwtService = new JwtService({ secret: SECRET });
  const authService = { validateSessionUser: vi.fn() };
  const apiKeys = { authenticate: vi.fn(), actorForStoredKey: vi.fn() };
  return {
    authenticator: new AuthenticatorService(jwtService, authService as never, apiKeys as never, { publicDemo, trustProxy }),
    jwtService,
    authService,
    apiKeys,
  };
}

function socketWith(auth: Record<string, unknown> | undefined, address = '10.1.1.1', forwardedFor?: string) {
  return { handshake: { auth, address, headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {} } } as never;
}

function openSocket(token: string) {
  const socket = Object.assign(new EventEmitter(), {
    id: randomUUID(),
    connected: true,
    handshake: { auth: { token }, address: '10.1.1.1', headers: {} },
    emit: vi.fn(),
    disconnect: vi.fn(),
  });
  socket.disconnect.mockImplementation(() => closeSocket(socket));
  return socket;
}

function closeSocket(socket: ReturnType<typeof openSocket>) {
  socket.connected = false;
  EventEmitter.prototype.emit.call(socket, 'disconnect');
}

describe('AuthenticatorService', () => {
  it('resolves a valid access token through the live session', async () => {
    const { authenticator, jwtService, authService } = makeAuthenticator();
    const user = { id: 7, sessionId: 11, credential: { kind: 'session', sessionId: 11 } };
    authService.validateSessionUser.mockResolvedValue(user);

    const token = jwtService.sign({ sub: 7, ver: 3, sid: 11, amr: 'password' });

    await expect(authenticator.authenticateAccessToken(token)).resolves.toBe(user);
    expect(authService.validateSessionUser).toHaveBeenCalledWith(7, 3, 'password', 11);
  });

  it('treats a token without a method as legacy', async () => {
    const { authenticator, authService } = makeAuthenticator();
    authService.validateSessionUser.mockResolvedValue({ id: 7 });

    await authenticator.authenticatePayload({ sub: 7, ver: 3, sid: 11 });

    expect(authService.validateSessionUser).toHaveBeenCalledWith(7, 3, 'legacy', 11);
  });

  it('rejects an expired token with the error a client re-authenticates from', async () => {
    const { authenticator, jwtService, authService } = makeAuthenticator();
    const token = jwtService.sign({ sub: 7, ver: 3, sid: 11 }, { expiresIn: -10 });

    await expect(authenticator.authenticateAccessToken(token)).rejects.toMatchObject({ name: 'TokenExpiredError' });
    expect(authService.validateSessionUser).not.toHaveBeenCalled();
  });

  it('rejects a token signed with another algorithm', async () => {
    const { authenticator, authService } = makeAuthenticator();
    const token = new JwtService({ secret: SECRET }).sign({ sub: 7, ver: 3, sid: 11 }, { algorithm: 'HS512' });

    await expect(authenticator.authenticateAccessToken(token)).rejects.toMatchObject({ name: 'JsonWebTokenError' });
    expect(authService.validateSessionUser).not.toHaveBeenCalled();
  });

  it('passes on a refusal of a revoked session, a bumped version, an inactive user or a disallowed method', async () => {
    const { authenticator, jwtService, authService } = makeAuthenticator();
    authService.validateSessionUser.mockRejectedValue(new UnauthorizedException());

    await expect(authenticator.authenticateAccessToken(jwtService.sign({ sub: 7, ver: 3, sid: 11 }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a socket without a string token before verifying anything', async () => {
    const { authenticator, authService } = makeAuthenticator();

    await expect(authenticator.authenticateSocket(socketWith(undefined))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(authenticator.authenticateSocket(socketWith({ token: '' }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(authenticator.authenticateSocket(socketWith({ token: ['a'] }))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(authService.validateSessionUser).not.toHaveBeenCalled();
  });

  it('authenticates a socket handshake token like an HTTP request', async () => {
    const { authenticator, jwtService, authService } = makeAuthenticator();
    authService.validateSessionUser.mockResolvedValue({ id: 7 });

    await expect(authenticator.authenticateSocket(socketWith({ token: jwtService.sign({ sub: 7, ver: 3, sid: 11 }) }))).resolves.toEqual({ id: 7 });
  });

  it('refuses a public demo visitor a socket, but not an admin or another account on the demo', async () => {
    const { authenticator, jwtService, authService } = makeAuthenticator(true);
    const token = jwtService.sign({ sub: 7, ver: 3, sid: 11 });
    authService.validateSessionUser.mockResolvedValueOnce({ id: 7, provisioningMethod: 'shared', isSuperuser: false });
    await expect(authenticator.authenticateSocket(socketWith({ token }))).rejects.toBeInstanceOf(ForbiddenException);

    for (const user of [
      { id: 1, provisioningMethod: 'local', isSuperuser: true },
      { id: 2, provisioningMethod: 'local', isSuperuser: false },
    ]) {
      authService.validateSessionUser.mockResolvedValueOnce(user);
      await expect(authenticator.authenticateSocket(socketWith({ token }))).resolves.toBe(user);
    }
  });

  it('authenticates an API key presented on a socket handshake through the key authenticator', async () => {
    const { authenticator, apiKeys, authService } = makeAuthenticator();
    apiKeys.authenticate.mockResolvedValue({ id: 7, credential: { kind: 'api_key' } });
    const key = 'bok_' + 'a'.repeat(49);

    await expect(authenticator.authenticateSocket(socketWith({ token: key }))).resolves.toMatchObject({ id: 7 });
    expect(apiKeys.authenticate).toHaveBeenCalledWith(key, '10.1.1.1');
    expect(authService.validateSessionUser).not.toHaveBeenCalled();
  });

  it.each([
    ['the client a trusted proxy names', '10.1.1.1', '203.0.113.7', undefined, '203.0.113.7'],
    ['the hop nearest the proxy, not what the client claimed', '10.1.1.1', '1.2.3.4, 203.0.113.7', undefined, '203.0.113.7'],
    ['the peer when it is not a trusted proxy', '198.51.100.9', '203.0.113.7', undefined, '198.51.100.9'],
    ['the peer when no proxy is trusted', '10.1.1.1', '203.0.113.7', false, '10.1.1.1'],
  ])('counts a refused socket API key against %s', async (_case, peer, forwardedFor, trustProxy, expected) => {
    const { authenticator, apiKeys } = makeAuthenticator(false, trustProxy);
    apiKeys.authenticate.mockRejectedValue(new UnauthorizedException());
    const key = 'bok_' + 'a'.repeat(49);

    await expect(authenticator.authenticateSocket(socketWith({ token: key }, peer, forwardedFor))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(apiKeys.authenticate).toHaveBeenCalledWith(key, expected);
  });

  describe('open sockets', () => {
    const account = {
      id: 7,
      isSuperuser: false,
      permissions: ['library_download', 'kobo_sync'],
      contentFilters: { includeTagIds: [], excludeTagIds: [4, 5], includeGenreIds: [], excludeGenreIds: [] },
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function connected(user: object = account, stillAllowed?: () => Promise<boolean>) {
      const setup = makeAuthenticator();
      const token = setup.jwtService.sign({ sub: 7, ver: 3, sid: 11, amr: 'password' }, { expiresIn: '15m' });
      setup.authService.validateSessionUser.mockResolvedValue(user);
      const connect = async () => {
        const socket = openSocket(token);
        await setup.authenticator.authenticateSocket(socket as never, stillAllowed);
        return socket;
      };
      return { ...setup, connect, socket: await connect() };
    }

    function expectDropped(socket: ReturnType<typeof openSocket>) {
      expect(socket.emit).toHaveBeenCalledWith('unauthorized', { reason: 'invalid_token' });
      expect(socket.disconnect).toHaveBeenCalledOnce();
    }

    it('drops every socket of a session revoked after they connected', async () => {
      const { authService, connect, socket } = await connected();
      const second = await connect();
      authService.validateSessionUser.mockRejectedValue(new UnauthorizedException());

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);

      expectDropped(socket);
      expectDropped(second);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('keeps a live session whose access token has run out, asking once per session however many sockets it has', async () => {
      const { authService, connect, socket } = await connected();
      await connect();
      authService.validateSessionUser.mockClear();
      authService.validateSessionUser.mockResolvedValue({
        ...account,
        permissions: [...account.permissions].reverse(),
        contentFilters: { ...account.contentFilters, excludeTagIds: [5, 4] },
      });

      await vi.advanceTimersByTimeAsync(20 * SOCKET_RECHECK_INTERVAL_MS);

      expect(authService.validateSessionUser).toHaveBeenCalledTimes(20);
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it.each([
      ['permissions', { permissions: ['library_download'] }],
      ['content filters', { contentFilters: { ...account.contentFilters, excludeTagIds: [4, 5, 6] } }],
      ['administrator power', { isSuperuser: true }],
    ])('drops a socket once the account has different %s', async (_what, change) => {
      const { authService, connect, socket } = await connected();
      authService.validateSessionUser.mockResolvedValue({ ...account, ...change });
      const reconnected = await connect();

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);

      expectDropped(socket);
      expect(reconnected.disconnect).not.toHaveBeenCalled();
    });

    it('drops a socket its gateway no longer allows', async () => {
      const stillAllowed = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const { socket } = await connected(account, stillAllowed);

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expect(socket.disconnect).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expectDropped(socket);
    });

    it('keeps sockets open through a failed lookup and asks again', async () => {
      const { authService, socket } = await connected();
      authService.validateSessionUser.mockRejectedValueOnce(new Error('database restarting')).mockRejectedValueOnce(new UnauthorizedException());

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expect(socket.disconnect).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expectDropped(socket);
    });

    it('stops asking once the last socket has gone', async () => {
      const { connect, socket } = await connected();
      const second = await connect();

      closeSocket(socket);
      expect(vi.getTimerCount()).toBe(1);
      closeSocket(second);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('never watches a socket that left during its handshake', async () => {
      const { authenticator, jwtService, authService } = makeAuthenticator();
      const socket = openSocket(jwtService.sign({ sub: 7, ver: 3, sid: 11 }));
      authService.validateSessionUser.mockImplementation(() => {
        closeSocket(socket);
        return Promise.resolve(account);
      });

      await authenticator.authenticateSocket(socket as never);

      expect(vi.getTimerCount()).toBe(0);
    });

    it('checks the stored key of an API key socket without presenting the key again', async () => {
      const { authenticator, apiKeys } = makeAuthenticator();
      const owner = { ...account, credential: { kind: 'api_key', keyId: 31 } };
      apiKeys.authenticate.mockResolvedValue(owner);
      apiKeys.actorForStoredKey.mockResolvedValueOnce(owner).mockResolvedValueOnce(null);
      const socket = openSocket('bok_' + 'a'.repeat(49));
      await authenticator.authenticateSocket(socket as never);

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expect(apiKeys.actorForStoredKey).toHaveBeenCalledWith(31, 7);
      expect(socket.disconnect).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_INTERVAL_MS);
      expectDropped(socket);
      expect(apiKeys.authenticate).toHaveBeenCalledOnce();
    });
  });
});
