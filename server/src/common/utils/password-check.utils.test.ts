const { compare, hash } = vi.hoisted(() => ({ compare: vi.fn(), hash: vi.fn() }));
vi.mock('bcryptjs', () => ({ compare, hash }));

import { checkPassword, hashPassword, MAX_WAITING_PASSWORD_CHECKS } from './password-check.utils';

describe('checkPassword', () => {
  it('runs one check at a time, however many arrive together', async () => {
    let running = 0;
    let mostAtOnce = 0;
    compare.mockImplementation(async (password: string, passwordHash: string) => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      return passwordHash === `hash:${password}`;
    });

    const answers = await Promise.all(
      Array.from({ length: MAX_WAITING_PASSWORD_CHECKS }, (_, index) => checkPassword(`secret-${index}`, 'hash:secret-3')),
    );

    expect(mostAtOnce).toBe(1);
    expect(answers.map((valid, index) => (valid ? index : null)).filter((index) => index !== null)).toEqual([3]);
  });

  it('lets the next check run after one that failed', async () => {
    compare.mockRejectedValueOnce(new Error('malformed hash')).mockResolvedValueOnce(true);

    const [broken, valid] = await Promise.allSettled([checkPassword('a', 'broken'), checkPassword('b', 'hash')]);

    expect(broken.status).toBe('rejected');
    expect(valid).toEqual({ status: 'fulfilled', value: true });
  });

  it('refuses a check at once when too many already wait, and takes new ones when they are done', async () => {
    let finishFirst!: (valid: boolean) => void;
    compare.mockClear();
    compare.mockResolvedValue(false).mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
    const accepted = Array.from({ length: 1 + MAX_WAITING_PASSWORD_CHECKS }, () => checkPassword('guess', 'hash'));

    await expect(checkPassword('secret', 'hash')).rejects.toMatchObject({
      status: 503,
      response: { errorCode: 'PASSWORD_CHECKS_BUSY', retryAfterSeconds: 5 },
    });
    expect(compare).toHaveBeenCalledTimes(1);

    finishFirst(false);
    await expect(Promise.all(accepted)).resolves.toHaveLength(1 + MAX_WAITING_PASSWORD_CHECKS);
    compare.mockResolvedValue(true);
    await expect(checkPassword('secret', 'hash')).resolves.toBe(true);
  });

  it('hashes a new password only when no check is running', async () => {
    let finishCheck!: (valid: boolean) => void;
    compare.mockReturnValueOnce(new Promise((resolve) => (finishCheck = resolve)));
    hash.mockResolvedValue('new-hash');

    const check = checkPassword('guess', 'hash');
    const hashed = hashPassword('new-password');
    await new Promise((resolve) => setImmediate(resolve));
    expect(hash).not.toHaveBeenCalled();

    finishCheck(false);
    await check;
    await expect(hashed).resolves.toBe('new-hash');
    expect(hash).toHaveBeenCalledWith('new-password', 12);
  });
});
