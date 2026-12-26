import { UnauthorizedException } from '@nestjs/common';

import { Permission } from '@bookorbit/types';

import { KoboDeviceIdFailureLimiter } from './kobo-device-id-failure-limiter';
import { KoboTokenGuard } from './kobo-token.guard';

function makeContext(request: Record<string, unknown>, reply = { header: vi.fn() }) {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => reply,
    }),
  } as never;
}

function makeDb() {
  const where = vi.fn().mockResolvedValue(undefined);
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });

  return {
    query: {
      koboDevices: {
        findFirst: vi.fn(),
      },
    },
    update,
    set,
    where,
  };
}

describe('KoboTokenGuard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects requests without a device token param', async () => {
    const db = makeDb();
    const guard = new KoboTokenGuard(
      db as never,
      { findActingUser: vi.fn() } as never,
      { userHas: vi.fn() } as never,
      new KoboDeviceIdFailureLimiter(),
    );

    await expect(guard.canActivate(makeContext({ params: {} }))).rejects.toThrow(UnauthorizedException);
    await expect(guard.canActivate(makeContext({ params: {} }))).rejects.toThrow('Missing device token');
  });

  it('rejects unknown tokens and owners who can no longer act', async () => {
    const db = makeDb();
    const authService = { findActingUser: vi.fn() };
    const permissionService = { userHas: vi.fn() };
    const guard = new KoboTokenGuard(db as never, authService as never, permissionService as never, new KoboDeviceIdFailureLimiter());
    const request = { params: { deviceToken: 'tok-1' } };

    db.query.koboDevices.findFirst.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: 9, token: 'tok-1', userId: 7 });
    authService.findActingUser.mockResolvedValueOnce(null);

    await expect(guard.canActivate(makeContext(request))).rejects.toThrow('Invalid device token');
    await expect(guard.canActivate(makeContext(request))).rejects.toThrow('Account not found or disabled');
    expect(authService.findActingUser).toHaveBeenCalledWith(7);
  });

  it('rejects users whose Kobo sync permission has been revoked', async () => {
    const db = makeDb();
    const authService = { findActingUser: vi.fn().mockResolvedValue({ id: 7, active: true }) };
    const permissionService = { userHas: vi.fn().mockReturnValue(false) };
    const guard = new KoboTokenGuard(db as never, authService as never, permissionService as never, new KoboDeviceIdFailureLimiter());

    db.query.koboDevices.findFirst.mockResolvedValue({ id: 9, token: 'tok-2', userId: 7 });

    await expect(guard.canActivate(makeContext({ params: { deviceToken: 'tok-2' } }))).rejects.toThrow('Kobo sync permission revoked');
    expect(permissionService.userHas).toHaveBeenCalledWith({ id: 7, active: true }, Permission.KoboSync);
  });

  it('attaches user and device context for valid tokens', async () => {
    const db = makeDb();
    const user = { id: 7, active: true, permissions: [Permission.KoboSync] };
    const authService = { findActingUser: vi.fn().mockResolvedValue(user) };
    const permissionService = { userHas: vi.fn().mockReturnValue(true) };
    const guard = new KoboTokenGuard(db as never, authService as never, permissionService as never, new KoboDeviceIdFailureLimiter());

    db.query.koboDevices.findFirst.mockResolvedValue({ id: 13, token: 'tok-13', userId: 7 });

    const request = { params: { deviceToken: 'tok-13' } } as Record<string, unknown>;
    await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);

    expect(request.user).toBe(user);
    expect(request.koboDevice).toEqual({ deviceId: 13, deviceToken: 'tok-13', userId: 7 });
    expect(db.update).toHaveBeenCalled();
    expect(db.where).toHaveBeenCalled();
  });

  it('does not fail auth when async last-seen update errors', async () => {
    const db = makeDb();
    db.where.mockRejectedValueOnce(new Error('update failed'));
    const authService = { findActingUser: vi.fn().mockResolvedValue({ id: 4, active: true }) };
    const permissionService = { userHas: vi.fn().mockReturnValue(true) };
    const guard = new KoboTokenGuard(db as never, authService as never, permissionService as never, new KoboDeviceIdFailureLimiter());

    db.query.koboDevices.findFirst.mockResolvedValue({ id: 2, token: 'tok', userId: 4 });

    await expect(guard.canActivate(makeContext({ params: { deviceToken: 'tok' } }))).resolves.toBe(true);
  });

  describe('calls that carry only a device id', () => {
    const PROXY = '10.0.0.1';

    function setup() {
      const db = makeDb();
      const authService = { findActingUser: vi.fn().mockResolvedValue({ id: 7, active: true }) };
      const permissionService = { userHas: vi.fn().mockReturnValue(true) };
      const guard = new KoboTokenGuard(db as never, authService as never, permissionService as never, new KoboDeviceIdFailureLimiter());
      const byDeviceId = (id: string, reply?: { header: vi.Mock }) =>
        guard.canActivate(makeContext({ params: {}, ip: PROXY, headers: { 'x-kobo-deviceid': id } }, reply));
      const byToken = (id: string) =>
        guard.canActivate(makeContext({ params: { deviceToken: 'tok' }, ip: PROXY, headers: { 'x-kobo-deviceid': id } }));
      const link = (linked: boolean) => db.query.koboDevices.findFirst.mockResolvedValue(linked ? { id: 13, token: 'tok', userId: 7 } : undefined);
      return { db, byDeviceId, byToken, link };
    }

    it('are accepted for a linked device, since the firmware sends no device token to these routes', async () => {
      const { byDeviceId, link } = setup();
      link(true);
      for (let i = 0; i < 40; i++) await expect(byDeviceId('real-kobo')).resolves.toBe(true);
    });

    it('stop being looked up once an address has guessed too many ids', async () => {
      const { db, byDeviceId, link } = setup();
      link(false);
      for (let i = 0; i < 20; i++) await expect(byDeviceId(`guess-${i}`)).rejects.toThrow('Unknown Kobo device');

      link(true);
      const reply = { header: vi.fn() };
      await expect(byDeviceId('lucky-guess', reply)).rejects.toMatchObject({ status: 429 });
      expect(reply.header).toHaveBeenCalledWith('Retry-After', expect.stringMatching(/^\d+$/));
      expect(db.query.koboDevices.findFirst).toHaveBeenCalledTimes(20);
    });

    it('keep working for a device that synced from an address others are guessing from', async () => {
      const { byDeviceId, byToken, link } = setup();
      link(true);
      await expect(byToken('real-kobo')).resolves.toBe(true);
      link(false);
      for (let i = 0; i < 20; i++) await expect(byDeviceId(`guess-${i}`)).rejects.toThrow('Unknown Kobo device');

      link(true);
      await expect(byDeviceId('real-kobo')).resolves.toBe(true);
    });

    it('do not let one unlinked device block its address for the others', async () => {
      const { byDeviceId, link } = setup();
      link(false);
      for (let i = 0; i < 40; i++) await expect(byDeviceId('unlinked-kobo')).rejects.toMatchObject({ status: i < 5 ? 401 : 429 });
      link(true);
      await expect(byDeviceId('real-kobo')).resolves.toBe(true);
    });

    it('do not limit calls that carry a device token', async () => {
      const { byDeviceId, byToken, link } = setup();
      link(false);
      for (let i = 0; i < 20; i++) await expect(byDeviceId(`guess-${i}`)).rejects.toThrow('Unknown Kobo device');
      link(true);
      await expect(byToken('new-kobo')).resolves.toBe(true);
    });
  });
});
