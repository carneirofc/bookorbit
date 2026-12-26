import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { buildRarFixture } from '../test-utils/rar-fixture';
import { ARCHIVE_BOUNDS, ReleaseArchiveError } from './release-archive';
import { openRarFile } from './unrar';

const ATTEMPTS = 40;

async function descriptorsLeftBy(attempt: () => Promise<unknown>): Promise<number> {
  await attempt().catch(() => undefined);
  const before = (await readdir('/dev/fd')).length;
  for (let made = 0; made < ATTEMPTS; made++) await expect(attempt()).rejects.toThrow();
  return (await readdir('/dev/fd')).length - before;
}

describe('RAR archives read through the module the whole server shares', () => {
  let workspace: string;
  let archivePath: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'unrar-'));
    archivePath = join(workspace, 'comic.cbr');
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  it('closes the page it was writing when the archive ends halfway through', async () => {
    const whole = buildRarFixture([{ name: '1.jpg', data: Buffer.alloc(200_000, 7) }]);
    await writeFile(archivePath, whole.subarray(0, 60_000));

    const left = await descriptorsLeftBy(async () => {
      const extractor = await openRarFile({ filepath: archivePath, targetPath: workspace });
      return [...extractor.extract({ files: ['1.jpg'] }).files];
    });

    expect(left).toBeLessThan(ATTEMPTS / 2);
  });

  it('closes an archive its reader gives up on', async () => {
    await writeFile(archivePath, buildRarFixture([{ name: '1.jpg', data: 'page' }]));

    const left = await descriptorsLeftBy(async () => {
      const extractor = await openRarFile({ filepath: archivePath, targetPath: workspace });
      const refuse = (): boolean => {
        throw new ReleaseArchiveError('refused');
      };
      return [...extractor.extract({ files: refuse }).files];
    });

    expect(left).toBeLessThan(ATTEMPTS / 2);
  });

  it('stops listing an archive once it holds more entries than allowed', async () => {
    const entries = Array.from({ length: ARCHIVE_BOUNDS.maxEntries + 50 }, (_, index) => ({ name: `${index}.jpg`, data: '' }));
    await writeFile(archivePath, buildRarFixture(entries));
    const extractor = await openRarFile({ filepath: archivePath });
    const listed: string[] = [];

    expect(() => {
      for (const { name } of extractor.getFileList().fileHeaders) listed.push(name);
    }).toThrow(ReleaseArchiveError);
    expect(listed).toHaveLength(ARCHIVE_BOUNDS.maxEntries);
  });
});
