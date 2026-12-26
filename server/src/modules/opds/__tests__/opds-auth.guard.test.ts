import { ExecutionContext, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Permission } from '@bookorbit/types';

import { OPDS_AUTH_MAX_IP_FAILURES, OPDS_AUTH_MAX_PAIR_FAILURES, OpdsAuthFailureLimiter } from '../opds-auth-failure-limiter';
import { createCoverToken, OpdsAuthGuard } from '../opds-auth.guard';
import type { OpdsRequestUser } from '../opds-auth.guard';
import type { OpdsUserService } from '../opds-user.service';
import type { AuthService } from '../../auth/auth.service';
import type { PermissionService } from '../../../common/services/permission.service';

const TEST_SECRET = 'test-jwt-secret';

function mockContext(authHeader?: string, tokenParam?: string, url = '/api/v1/opds/libraries') {
  const query: Record<string, string> = {};
  if (tokenParam) query.t = tokenParam;
  const request: Record<string, unknown> = { headers: { authorization: authHeader }, query, url };
  const reply = { header: vi.fn() };
  return {
    request,
    reply,
    context: {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => reply,
      }),
    } as unknown as ExecutionContext,
  };
}

const OPDS_USER = {
  id: 10,
  userId: 1,
  username: 'reader',
  passwordHash: '$2a',
  sortOrder: 'recent' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const PARENT_USER = { id: 1, username: 'admin', name: 'Admin', active: true };
const FULL_USER = {
  id: 1,
  username: 'admin',
  name: 'Admin',
  email: null,
  active: true,
  isSuperuser: false,
  isDefaultPassword: false,
  tokenVersion: 1,
  settings: {},
  avatarUrl: null,
  provisioningMethod: 'local',
  permissions: [Permission.OpdsAccess],
};

function makeGuard(overrides: { validateResult?: unknown; fullUser?: unknown; userHas?: boolean } = {}) {
  const opdsUserService = {
    validateCredentials: vi
      .fn()
      .mockResolvedValue(overrides.validateResult !== undefined ? overrides.validateResult : { opdsUser: OPDS_USER, parentUser: PARENT_USER }),
  };
  const authService = {
    findActingUser: vi.fn().mockResolvedValue(overrides.fullUser !== undefined ? overrides.fullUser : FULL_USER),
  };
  const permissionService = {
    userHas: vi.fn().mockReturnValue(overrides.userHas !== undefined ? overrides.userHas : true),
  };
  const configService = { get: vi.fn().mockReturnValue(TEST_SECRET) };
  return new OpdsAuthGuard(
    opdsUserService as unknown as OpdsUserService,
    authService as unknown as AuthService,
    permissionService as unknown as PermissionService,
    configService as unknown as ConfigService,
    new OpdsAuthFailureLimiter(),
  );
}

function basicHeader(user: string, pass: string) {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

describe('OpdsAuthGuard', () => {
  it('returns 401 with WWW-Authenticate when no Authorization header', async () => {
    const guard = makeGuard();
    const { context, reply } = mockContext(undefined);
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(reply.header).toHaveBeenCalledWith('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
  });

  it('returns 401 when Authorization is not Basic', async () => {
    const guard = makeGuard();
    const { context, reply } = mockContext('Bearer xyz');
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(reply.header).toHaveBeenCalledWith('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
  });

  it('returns 401 when decoded credentials have no colon', async () => {
    const guard = makeGuard();
    const header = `Basic ${Buffer.from('nocolon').toString('base64')}`;
    const { context, reply } = mockContext(header);
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(reply.header).toHaveBeenCalledWith('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
  });

  it('returns 401 when credentials are invalid', async () => {
    const guard = makeGuard({ validateResult: null });
    const { context, reply } = mockContext(basicHeader('bad', 'creds'));
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(reply.header).toHaveBeenCalledWith('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
  });

  it('returns 401 when parent user is inactive', async () => {
    const guard = makeGuard({ validateResult: { opdsUser: OPDS_USER, parentUser: { ...PARENT_USER, active: false } } });
    const { context } = mockContext(basicHeader('reader', 'pass'));
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('returns 401 when the parent account cannot act (missing, or a shared account with no live magic link)', async () => {
    const guard = makeGuard({ fullUser: null });
    const { context } = mockContext(basicHeader('reader', 'pass'));
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('returns 403 when parent user lacks opds_access permission', async () => {
    const guard = makeGuard({ userHas: false });
    const { context } = mockContext(basicHeader('reader', 'pass'));
    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('rejects token auth on non-image routes with Basic challenge', async () => {
    const guard = makeGuard();
    const token = createCoverToken(FULL_USER, TEST_SECRET);
    const { context, reply } = mockContext(undefined, token, '/api/v1/opds/libraries');
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(reply.header).toHaveBeenCalledWith('WWW-Authenticate', 'Basic realm="bookorbit OPDS"');
  });

  it('accepts token auth on image routes', async () => {
    const guard = makeGuard();
    const token = createCoverToken(FULL_USER, TEST_SECRET);
    const { context, request } = mockContext(undefined, token, '/api/v1/opds/42/cover');
    const result = await guard.canActivate(context);
    expect(result).toBe(true);
    expect((request.opdsUser as OpdsRequestUser).userId).toBe(1);
  });

  it('rejects a valid cover token for an account that cannot act, such as a shared account with no live magic link', async () => {
    const guard = makeGuard({ fullUser: null });
    const token = createCoverToken(FULL_USER, TEST_SECRET);
    const { context } = mockContext(undefined, token, '/api/v1/opds/42/cover');
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a cover token made before the account signed out everywhere, or for another account', async () => {
    const guard = makeGuard({ fullUser: { ...FULL_USER, tokenVersion: 2 } });
    const opens = (token: string) => guard.canActivate(mockContext(undefined, token, '/api/v1/opds/42/cover').context);

    await expect(opens(createCoverToken(FULL_USER, TEST_SECRET))).rejects.toThrow('Invalid token');
    const [, foreignSignature] = createCoverToken({ id: 2, tokenVersion: 2 }, TEST_SECRET).split('.');
    await expect(opens(`1.${foreignSignature}`)).rejects.toThrow('Invalid token');
    await expect(opens(createCoverToken({ id: 1, tokenVersion: 2 }, TEST_SECRET))).resolves.toBe(true);
  });

  it.each([
    '1',
    '1.',
    'x.0123456789abcdef0123456789abcdef',
    '1.0123456789ABCDEF0123456789ABCDEF',
    '1.short',
    '9999999999.0123456789abcdef0123456789abcdef',
  ])('refuses the malformed cover token %s without looking anybody up', async (token) => {
    const guard = makeGuard();
    await expect(guard.canActivate(mockContext(undefined, token, '/api/v1/opds/42/cover').context)).rejects.toThrow('Invalid token');
    expect(guard['authService'].findActingUser).not.toHaveBeenCalled();
  });

  it('rejects a same-length tampered cover token', async () => {
    const guard = makeGuard();
    const token = createCoverToken(FULL_USER, TEST_SECRET);
    const tamperedToken = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    const { context } = mockContext(undefined, tamperedToken, '/api/v1/opds/42/cover');
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('attaches opdsUser to request on success', async () => {
    const guard = makeGuard();
    const { context, request } = mockContext(basicHeader('reader', 'pass'));
    const result = await guard.canActivate(context);
    expect(result).toBe(true);
    const opdsUser = request.opdsUser as OpdsRequestUser;
    expect(opdsUser.opdsUserId).toBe(10);
    expect(opdsUser.userId).toBe(1);
    expect(opdsUser.username).toBe('reader');
    expect(opdsUser.sortOrder).toBe('recent');
    expect(opdsUser.isSuperuser).toBe(false);
    expect(typeof opdsUser.coverToken).toBe('string');
    expect(opdsUser.coverToken).toMatch(/^1\./);
  });

  it('handles password containing colons', async () => {
    const guard = makeGuard();
    const { context } = mockContext(basicHeader('reader', 'pa:ss:word'));
    await guard.canActivate(context);
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    expect(svc.validateCredentials).toHaveBeenCalledWith('reader', 'pa:ss:word');
  });

  it('answers 429 after repeated failures without checking the password again', async () => {
    const guard = makeGuard({ validateResult: null });
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    for (let i = 0; i < OPDS_AUTH_MAX_PAIR_FAILURES; i++) {
      await expect(guard.canActivate(mockContext(basicHeader('reader', `guess-${i}`)).context)).rejects.toThrow(UnauthorizedException);
    }
    const { context, reply } = mockContext(basicHeader('reader', 'pass'));
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 429 });
    expect(reply.header).toHaveBeenCalledWith('Retry-After', expect.stringMatching(/^\d+$/));
    expect(svc.validateCredentials).toHaveBeenCalledTimes(OPDS_AUTH_MAX_PAIR_FAILURES);
  });

  it('keeps serving a reader who signed in before others at the same address used up its limit', async () => {
    const guard = makeGuard();
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    const signIn = (name: string, password = 'pass') => guard.canActivate(mockContext(basicHeader(name, password)).context);
    await expect(signIn('reader')).resolves.toBe(true);

    svc.validateCredentials.mockResolvedValue(null);
    for (let i = 0; i < OPDS_AUTH_MAX_IP_FAILURES; i++) await expect(signIn(`guess-${i}`)).rejects.toThrow(UnauthorizedException);
    await expect(signIn('stranger')).rejects.toMatchObject({ status: 429 });

    svc.validateCredentials.mockResolvedValue({ opdsUser: OPDS_USER, parentUser: PARENT_USER });
    await expect(signIn('reader')).resolves.toBe(true);
  });

  it('does not reveal a correct guess that raced past the limit in a parallel burst', async () => {
    const guard = makeGuard();
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    svc.validateCredentials.mockImplementation((_user: string, password: string) =>
      password === 'correct'
        ? new Promise((resolve) => setTimeout(() => resolve({ opdsUser: OPDS_USER, parentUser: PARENT_USER }), 5))
        : Promise.resolve(null),
    );
    const guesses = [...Array.from({ length: OPDS_AUTH_MAX_PAIR_FAILURES }, (_, i) => `guess-${i}`), 'correct'];
    const results = await Promise.allSettled(guesses.map((guess) => guard.canActivate(mockContext(basicHeader('reader', guess)).context)));
    expect(results.at(-1)).toMatchObject({ status: 'rejected', reason: { status: 429 } });
  });

  it('stops checking passwords once a parallel burst reaches the limit', async () => {
    const guard = makeGuard({ validateResult: null });
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) => guard.canActivate(mockContext(basicHeader('reader', `guess-${i}`)).context)),
    );
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(svc.validateCredentials).toHaveBeenCalledTimes(OPDS_AUTH_MAX_PAIR_FAILURES);
  });

  it('serves a parallel burst of valid requests, also after a check that threw', async () => {
    const guard = makeGuard();
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    svc.validateCredentials.mockRejectedValueOnce(new Error('database unavailable'));
    const results = await Promise.allSettled(Array.from({ length: 30 }, () => guard.canActivate(mockContext(basicHeader('reader', 'pass')).context)));
    expect(results.map((result) => result.status)).toEqual(['rejected', ...Array.from({ length: 29 }, () => 'fulfilled')]);
  });

  it('does not count a sign-in that was refused because too many password checks wait', async () => {
    const guard = makeGuard();
    const svc = (guard as unknown as { opdsUserService: { validateCredentials: vi.Mock } }).opdsUserService;
    const signIn = () => guard.canActivate(mockContext(basicHeader('reader', 'pass')).context);
    svc.validateCredentials.mockRejectedValue(new ServiceUnavailableException());
    for (let i = 0; i <= OPDS_AUTH_MAX_PAIR_FAILURES; i++) await expect(signIn()).rejects.toMatchObject({ status: 503 });

    svc.validateCredentials.mockResolvedValue({ opdsUser: OPDS_USER, parentUser: PARENT_USER });
    await expect(signIn()).resolves.toBe(true);
  });

  it('never blocks a reader that keeps sending valid credentials', async () => {
    const guard = makeGuard();
    for (let i = 0; i < 50; i++) await expect(guard.canActivate(mockContext(basicHeader('reader', 'pass')).context)).resolves.toBe(true);
  });
});
