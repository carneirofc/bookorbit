import { statfs } from 'fs/promises';

import { spendableBytes } from './free-space';

vi.mock('fs/promises', () => ({ statfs: vi.fn() }));

const GIB = 1024n ** 3n;

function volume(totalBytes: bigint, availableBytes: bigint): void {
  vi.mocked(statfs).mockResolvedValue({ bsize: 4096n, blocks: totalBytes / 4096n, bavail: availableBytes / 4096n } as never);
}

describe('spendableBytes', () => {
  it('keeps 1 GiB back on a large volume and 5 percent on a small one', async () => {
    volume(100n * GIB, 10n * GIB);
    await expect(spendableBytes('/data')).resolves.toBe(Number(9n * GIB));
    volume(10n * GIB, 10n * GIB);
    await expect(spendableBytes('/data')).resolves.toBe(Number(10n * GIB) * 0.95);
  });

  it('reports nothing to spend once the reserve is all that is left', async () => {
    volume(100n * GIB, GIB / 2n);
    await expect(spendableBytes('/data')).resolves.toBe(0);
  });

  it('sets no limit when the filesystem does not say how large it is', async () => {
    volume(0n, 0n);
    await expect(spendableBytes('/data')).resolves.toBe(Number.POSITIVE_INFINITY);
    vi.mocked(statfs).mockRejectedValue(new Error('ENOSYS'));
    await expect(spendableBytes('/data')).resolves.toBe(Number.POSITIVE_INFINITY);
  });
});
