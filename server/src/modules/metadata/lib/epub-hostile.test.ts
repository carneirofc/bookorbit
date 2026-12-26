import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { CONTAINER_XML_MAX_BYTES, COVER_IMAGE_MAX_BYTES, PACKAGE_DOCUMENT_MAX_BYTES } from '../../../common/zip-entry-buffer';
import { understateZipEntrySize, writeZipFixture } from '../../../common/test-utils/zip-fixture';
import { extractEpubCover } from './cover-epub';
import { extractEpubMetadata } from './epub';

const CONTAINER = '<container><rootfiles><rootfile full-path="OPS/content.opf"/></rootfiles></container>';
const OPF = `<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Dune</dc:title></metadata>
<manifest><item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest><spine/></package>`;

function padded(document: string, bytes: number): Buffer {
  return Buffer.concat([Buffer.from(document), Buffer.alloc(bytes, ' ')]);
}

describe('EPUB entries that expand past their limit', () => {
  let directory: string;
  let bookPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'epub-hostile-'));
    bookPath = join(directory, 'book.epub');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('reads the title of a book whose entries stay within their limits', async () => {
    await writeZipFixture(bookPath, { 'META-INF/container.xml': CONTAINER, 'OPS/content.opf': OPF });

    await expect(extractEpubMetadata(bookPath)).resolves.toMatchObject({ title: 'Dune' });
  });

  it.each([
    ['META-INF/container.xml', CONTAINER_XML_MAX_BYTES],
    ['OPS/content.opf', PACKAGE_DOCUMENT_MAX_BYTES],
  ])('reads no metadata when %s inflates past its limit under an understated size', async (entryName, limit) => {
    const entries: Record<string, string | Buffer> = { 'META-INF/container.xml': CONTAINER, 'OPS/content.opf': OPF };
    entries[entryName] = padded(String(entries[entryName]), limit);
    await writeZipFixture(bookPath, entries);
    await understateZipEntrySize(bookPath, entryName, 100);

    await expect(extractEpubMetadata(bookPath)).resolves.toBeNull();
    await expect(extractEpubCover(bookPath)).resolves.toBeNull();
  });

  it('gives up quickly on a cover page made of image tags that never end', { timeout: 3_000 }, async () => {
    await writeZipFixture(bookPath, {
      'META-INF/container.xml': CONTAINER,
      'OPS/content.opf': OPF.replace('cover.jpg', 'cover.xhtml').replace('image/jpeg" properties="cover-image', 'application/xhtml+xml'),
      'OPS/cover.xhtml': '<img '.repeat(60_000),
    });

    await expect(extractEpubCover(bookPath)).resolves.toBeNull();
  });

  it('takes no cover from an image entry that declares more than the limit', async () => {
    await writeZipFixture(bookPath, {
      'META-INF/container.xml': CONTAINER,
      'OPS/content.opf': OPF,
      'OPS/cover.jpg': Buffer.alloc(COVER_IMAGE_MAX_BYTES + 1),
    });

    await expect(extractEpubCover(bookPath)).resolves.toBeNull();
  });
});
