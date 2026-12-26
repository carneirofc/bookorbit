import { UnprocessableEntityException } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { ARCHIVE_BOUNDS } from '../../../common/archive/release-archive';
import { MAX_CBZ_ENTRY_BYTES } from '../../../common/cbz-zip-reader';
import { buildRarFixture, type RarFixtureEntry } from '../../../common/test-utils/rar-fixture';
import { CbzService } from './cbz.service';

describe('CbzService CBR pages against the real unrar module', () => {
  const user = { id: 9, isSuperuser: false, permissions: [] } as any;
  let workspace: string;
  let service: CbzService;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'bookorbit-cbr-real-'));
    const verifyFileAccess = vi.fn().mockResolvedValue({ format: 'cbr', absolutePath: join(workspace, 'comic.cbr') });
    service = new CbzService({ verifyFileAccess } as any);
  });

  afterEach(async () => {
    await service.onModuleDestroy();
    await rm(workspace, { recursive: true, force: true });
  });

  async function writeComic(entries: RarFixtureEntry[]): Promise<void> {
    await writeFile(join(workspace, 'comic.cbr'), buildRarFixture([...entries, { name: 'padding.bin', data: Buffer.alloc(1024 * 1024) }]));
  }

  async function readPage(pageIndex: number): Promise<string> {
    const page = await service.streamPage(1, pageIndex, user);
    if (page.notModified) throw new Error('expected page bytes');
    const chunks: Buffer[] = [];
    for await (const chunk of page.stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString();
  }

  it('refuses the page that declares more than the page limit and serves the others', async () => {
    await writeComic([
      { name: '1.jpg', data: 'page one' },
      { name: '2.jpg', data: 'bomb', declaredBytes: MAX_CBZ_ENTRY_BYTES + 1 },
    ]);

    await expect(service.getPageCount(1, user)).resolves.toBe(2);
    await expect(readPage(0)).resolves.toBe('page one');
    await expect(readPage(1)).rejects.toThrow(UnprocessableEntityException);
  });

  it('refuses a page whose name an oversized entry also uses', async () => {
    await writeComic([
      { name: '1.jpg', data: 'bomb', declaredBytes: MAX_CBZ_ENTRY_BYTES + 1 },
      { name: '1.jpg', data: 'small' },
    ]);

    await expect(readPage(0)).rejects.toThrow(UnprocessableEntityException);
    await expect(readPage(1)).rejects.toThrow(UnprocessableEntityException);
  });

  it('refuses an archive that holds more entries than a comic has', async () => {
    await writeComic(Array.from({ length: ARCHIVE_BOUNDS.maxEntries + 1 }, (_, index) => ({ name: `${index}.jpg`, data: '' })));

    await expect(service.getPageCount(1, user)).rejects.toThrow(UnprocessableEntityException);
  });

  it('refuses an archive that declares far more than its own size', async () => {
    await writeComic([
      { name: '1.jpg', data: 'page one' },
      { name: '2.jpg', data: 'bomb', declaredBytes: 5 * 1024 ** 3 },
    ]);

    await expect(service.getPageCount(1, user)).rejects.toThrow(UnprocessableEntityException);
  });
});
