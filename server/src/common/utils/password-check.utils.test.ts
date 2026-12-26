const { compare } = vi.hoisted(() => ({ compare: vi.fn() }));
vi.mock('bcryptjs', () => ({ compare }));

import { checkPassword } from './password-check.utils';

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

    const answers = await Promise.all(Array.from({ length: 10 }, (_, index) => checkPassword(`secret-${index}`, 'hash:secret-3')));

    expect(mostAtOnce).toBe(1);
    expect(answers.map((valid, index) => (valid ? index : null)).filter((index) => index !== null)).toEqual([3]);
  });

  it('lets the next check run after one that failed', async () => {
    compare.mockRejectedValueOnce(new Error('malformed hash')).mockResolvedValueOnce(true);

    const [broken, valid] = await Promise.allSettled([checkPassword('a', 'broken'), checkPassword('b', 'hash')]);

    expect(broken.status).toBe('rejected');
    expect(valid).toEqual({ status: 'fulfilled', value: true });
  });
});
