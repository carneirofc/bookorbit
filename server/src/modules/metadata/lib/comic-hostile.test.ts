import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { getSevenZip } from '../../../common/sevenzip';
import { buildRarFixture } from '../../../common/test-utils/rar-fixture';
import { writeSevenZipFixture } from '../../../common/test-utils/sevenzip-fixture';
import { COVER_IMAGE_MAX_BYTES } from '../../../common/zip-entry-buffer';
import { extractCb7Metadata, extractCbrMetadata } from './cbz-metadata';
import { extractCb7Cover } from './cover-cb7';
import { extractCbrCover } from './cover-cbr';

const MIB = 1024 * 1024;
const COMIC_INFO = '<ComicInfo><Title>Akira</Title></ComicInfo>';

describe('comic archives read for metadata and covers', () => {
  let workspace: string;
  let comicPath: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'comic-hostile-'));
    comicPath = join(workspace, 'comic');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  });

  describe('CB7', () => {
    it('takes the first image by file name and extracts no other entry', async () => {
      await writeSevenZipFixture(comicPath, { 'b/1.jpg': 'first', 'a/2.jpg': 'second', 'notes.txt': 'text' });
      const callMain = vi.spyOn(await getSevenZip(), 'callMain');

      await expect(extractCb7Cover(comicPath)).resolves.toEqual(Buffer.from('first'));
      expect(callMain.mock.calls.flat(2)).toContain('b/1.jpg');
      expect(callMain.mock.calls.flat(2)).not.toContain('a/2.jpg');
    });

    it('takes no cover from an archive that expands far beyond its size', async () => {
      await writeSevenZipFixture(comicPath, { '1.jpg': 'cover', '2.jpg': Buffer.alloc(16 * MIB) });

      await expect(extractCb7Cover(comicPath)).resolves.toBeNull();
    });

    it('reads ComicInfo.xml, and ignores one that is implausibly large', async () => {
      await writeSevenZipFixture(comicPath, { 'ComicInfo.xml': COMIC_INFO, '1.jpg': 'page' });
      await expect(extractCb7Metadata(comicPath)).resolves.toMatchObject({ title: 'Akira' });

      await writeSevenZipFixture(comicPath, { 'ComicInfo.xml': COMIC_INFO + ' '.repeat(9 * MIB) });
      await expect(extractCb7Metadata(comicPath)).resolves.toBeNull();
    });
  });

  describe('CBR', () => {
    it('takes the first image that stays within the cover limit', async () => {
      await writeFile(
        comicPath,
        buildRarFixture([
          { name: '1.jpg', data: 'huge', declaredBytes: COVER_IMAGE_MAX_BYTES + 1 },
          { name: '2.jpg', data: 'x'.repeat(2 * MIB) },
        ]),
      );

      await expect(extractCbrCover(comicPath)).resolves.toHaveLength(2 * MIB);
    });

    it('never picks a name that another entry uses for an oversized image', async () => {
      await writeFile(
        comicPath,
        buildRarFixture([
          { name: '1.jpg', data: 'huge', declaredBytes: COVER_IMAGE_MAX_BYTES + 1 },
          { name: '1.jpg', data: 'x'.repeat(2 * MIB) },
        ]),
      );

      await expect(extractCbrCover(comicPath)).resolves.toBeNull();
    });

    it('takes no cover from an archive that declares far more than its size', async () => {
      await writeFile(
        comicPath,
        buildRarFixture([
          { name: '1.jpg', data: 'cover' },
          { name: '2.jpg', data: 'huge', declaredBytes: 5 * 1024 * MIB },
        ]),
      );

      await expect(extractCbrCover(comicPath)).resolves.toBeNull();
    });

    it('reads ComicInfo.xml, and ignores one that is implausibly large', async () => {
      await writeFile(comicPath, buildRarFixture([{ name: 'ComicInfo.xml', data: COMIC_INFO }]));
      await expect(extractCbrMetadata(comicPath)).resolves.toMatchObject({ title: 'Akira' });

      await writeFile(comicPath, buildRarFixture([{ name: 'ComicInfo.xml', data: COMIC_INFO + ' '.repeat(9 * MIB) }]));
      await expect(extractCbrMetadata(comicPath)).resolves.toBeNull();
    });
  });
});
