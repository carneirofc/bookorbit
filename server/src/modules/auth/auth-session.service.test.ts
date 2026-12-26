import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { authConfig } from '../../config/config';
import { AuthSessionRepository } from './auth-session.repository';
import { AuthSessionService } from './auth-session.service';
import { hashRefreshToken, nextRefreshToken } from './refresh-token.utils';

const secret = 'unit-test-session-secret';
const user = { id: 9, userId: 1, tokenVersion: 2, authenticationMethod: 'password' };
async function fixture(config: { sessionMaxAgeMs?: number } = {}) {
  const repository = { create: vi.fn().mockImplementation((data: object) => Promise.resolve({ ...user, ...data })), exchange: vi.fn() };
  const jwt = new JwtService({ secret, signOptions: { expiresIn: '15m', algorithm: 'HS256' } });
  const module = await Test.createTestingModule({
    providers: [
      AuthSessionService,
      { provide: AuthSessionRepository, useValue: repository },
      { provide: JwtService, useValue: jwt },
      { provide: authConfig.KEY, useValue: { jwtSecret: secret, jwtRefreshExpiresIn: '7d', refreshRotationGraceMs: 30_000, ...config } },
    ],
  }).compile();
  return { service: module.get(AuthSessionService), repository, jwt };
}

describe('AuthSessionService', () => {
  it('issues a scoped JWT and opaque refresh token, storing only the refresh hash', async () => {
    const { service, repository, jwt } = await fixture();
    const result = await service.issue(1, 2, 'password', { clientKind: 'native', deviceLabel: ' iOS ' });
    expect(result.refreshToken).toMatch(/^[a-f0-9]{64}$/);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1, tokenVersion: 2, clientKind: 'native', deviceLabel: 'iOS' }),
      hashRefreshToken(result.refreshToken),
      undefined,
    );
    const claims = jwt.verify(result.accessToken);
    expect(claims).toMatchObject({ sub: 1, ver: 2, sid: 9, amr: 'password' });
    expect(result.accessTokenExpiresAt).toBe(new Date(claims.exp * 1000).toISOString());
    expect(result.sessionId).toBe(9);
  });

  it('does not sign when an account changed while login was in flight', async () => {
    const { service, repository, jwt } = await fixture();
    repository.create.mockResolvedValue(null);
    const sign = vi.spyOn(jwt, 'sign');
    await expect(service.issue(1, 2, 'password')).rejects.toThrow(UnauthorizedException);
    expect(sign).not.toHaveBeenCalled();
  });

  it('recovers the identical replacement across independent server instances', async () => {
    const first = await fixture();
    const restarted = await fixture();
    const expiresAt = new Date(Date.now() + 60_000);
    for (const context of [first, restarted]) context.repository.exchange.mockResolvedValue({ session: user, refresh: { expiresAt }, tokenIndex: 1 });
    const raw = 'a'.repeat(64);
    const a = await first.service.refresh(raw, 1, 2, 9);
    const b = await restarted.service.refresh(raw, 1, 2, 9);
    expect(a.refreshToken).toBe(b.refreshToken);
    expect(a.refreshToken).not.toBe(raw);
    expect(b.refreshTokenExpiresAt).toBe(a.refreshTokenExpiresAt);
    expect(first.repository.exchange).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 9,
        userId: 1,
        tokenVersion: 2,
        tokenHashes: expect.arrayContaining([hashRefreshToken(raw), hashRefreshToken(a.refreshToken)]),
      }),
    );
  });

  it.each([
    { sessionMaxAgeMs: undefined, lifetimeMs: 7 * 86_400_000 },
    { sessionMaxAgeMs: 30 * 86_400_000, lifetimeMs: 7 * 86_400_000 },
    { sessionMaxAgeMs: 3_600_000, lifetimeMs: 3_600_000 },
  ])('starts a session of $lifetimeMs ms with a maximum age of $sessionMaxAgeMs and passes the limit on', async ({ sessionMaxAgeMs, lifetimeMs }) => {
    const { service, repository } = await fixture({ sessionMaxAgeMs });
    const before = Date.now();
    const issued = await service.issue(1, 2, 'password');
    const lifetime = Date.parse(issued.refreshTokenExpiresAt) - before;
    expect(lifetime).toBeGreaterThanOrEqual(lifetimeMs);
    expect(lifetime).toBeLessThan(lifetimeMs + 10_000);

    repository.exchange.mockResolvedValue({ session: user, refresh: { expiresAt: new Date() }, tokenIndex: 1 });
    await service.refresh('a'.repeat(64), 1, 2, 9);
    expect(repository.exchange).toHaveBeenCalledWith(expect.objectContaining({ maxAgeMs: sessionMaxAgeMs }));
  });

  it('fails closed when rotation or recovery is rejected', async () => {
    const { service, repository } = await fixture();
    repository.exchange.mockResolvedValue(null);
    await expect(service.refresh('a'.repeat(64), 1, 2, 9)).rejects.toThrow(UnauthorizedException);
  });

  it('uses a keyed, domain-separated successor rather than a publicly computable hash', () => {
    const token = 'a'.repeat(64);
    expect(nextRefreshToken(token, secret)).not.toBe(hashRefreshToken(token));
    expect(nextRefreshToken(token, secret)).not.toBe(nextRefreshToken(token, 'another-secret'));
  });
});
