import { randomBytes } from 'crypto';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { createSevenZipTempId, getSevenZip, type SevenZipModule } from '../sevenzip';
import { forwardSevenZipOutput } from '../sevenzip-output';
import { writeSevenZipFixture } from '../test-utils/sevenzip-fixture';
import { assertArchiveExpansion, extractSevenZipEntry, listSevenZipEntries } from './archive-expansion';
import { ARCHIVE_BOUNDS, ReleaseArchiveError } from './release-archive';

const MIB = 1024 * 1024;

describe('assertArchiveExpansion', () => {
  it('accepts a large comic whose pages barely compress', () => {
    expect(() => assertArchiveExpansion({ entryCount: 1_200, expandedBytes: 3 * 1024 * MIB, archiveBytes: 2.9 * 1024 * MIB })).not.toThrow();
  });

  it('accepts a tiny archive whatever its ratio', () => {
    expect(() => assertArchiveExpansion({ entryCount: 2, expandedBytes: MIB, archiveBytes: 100 })).not.toThrow();
  });

  it.each([
    ['entry count', { entryCount: ARCHIVE_BOUNDS.maxEntries + 1, expandedBytes: MIB, archiveBytes: MIB }],
    ['total size', { entryCount: 1, expandedBytes: ARCHIVE_BOUNDS.maxTotalBytes + 1, archiveBytes: ARCHIVE_BOUNDS.maxTotalBytes }],
    ['compression ratio', { entryCount: 1, expandedBytes: 201 * MIB, archiveBytes: MIB }],
  ])('refuses an archive over the %s bound', (_bound, expansion) => {
    expect(() => assertArchiveExpansion(expansion)).toThrow(ReleaseArchiveError);
  });
});

describe('listSevenZipEntries', () => {
  function listingOf(entries: { path: string; size: string }[]): SevenZipModule {
    const lines = ['Type = 7z', '', '----------', ...entries.flatMap(({ path, size }) => [`Path = ${path}`, `Size = ${size}`])];
    return { callMain: () => lines.forEach(forwardSevenZipOutput) } as unknown as SevenZipModule;
  }

  it('refuses an archive with more entries than the bound', () => {
    const entries = Array.from({ length: ARCHIVE_BOUNDS.maxEntries + 1 }, (_, index) => ({ path: `${index}.jpg`, size: '1' }));

    expect(() => listSevenZipEntries(listingOf(entries), '/a')).toThrow(ReleaseArchiveError);
  });

  it('treats an entry without a declared size as unbounded', () => {
    const [entry] = listSevenZipEntries(listingOf([{ path: '1.jpg', size: '' }]), '/a');

    expect(entry.sizeBytes).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('7z entries against the real 7z module', () => {
  let workspace: string;
  let sevenZip: SevenZipModule;
  let archivePath: string;
  let outDir: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'archive-expansion-'));
    sevenZip = await getSevenZip();
    archivePath = `/${createSevenZipTempId('archive')}`;
    outDir = `/${createSevenZipTempId('out')}`;
    sevenZip.FS.mkdir(outDir);
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  function extractEntry(entryPath: string, maxBytes: number): void {
    const archiveBytes = sevenZip.FS.stat(archivePath).size;
    extractSevenZipEntry(sevenZip, listSevenZipEntries(sevenZip, archivePath), { archivePath, archiveBytes, outDir, entryPath, maxBytes });
  }

  async function mountArchive(...layers: Record<string, string | Buffer>[]): Promise<void> {
    const file = join(workspace, 'comic.cb7');
    await writeSevenZipFixture(file, ...layers);
    const bytes = await readFile(file);
    const descriptor = sevenZip.FS.open(archivePath, 'w+');
    sevenZip.FS.write(descriptor, bytes, 0, bytes.length);
    sevenZip.FS.close(descriptor);
  }

  it('lists every entry with its expanded size', async () => {
    await mountArchive({ '漫画 01.jpg': 'page', 'extras/credits.png': Buffer.alloc(3 * MIB) });

    const entries = listSevenZipEntries(sevenZip, archivePath);

    expect(entries).toContainEqual({ path: '漫画 01.jpg', sizeBytes: 4 });
    expect(entries).toContainEqual({ path: 'extras/credits.png', sizeBytes: 3 * MIB });
  });

  it('lists nothing for a file that is not a 7z archive', () => {
    const descriptor = sevenZip.FS.open(archivePath, 'w+');
    sevenZip.FS.write(descriptor, Buffer.from('not an archive'), 0, 14);
    sevenZip.FS.close(descriptor);

    expect(listSevenZipEntries(sevenZip, archivePath)).toEqual([]);
  });

  it('extracts one entry by its literal name and no other', async () => {
    await mountArchive({ '*.jpg': 'chosen', '1.jpg': 'other' });

    extractEntry('*.jpg', MIB);

    expect(sevenZip.FS.readdir(outDir)).toEqual(['.', '..', '*.jpg']);
  });

  it('refuses an entry that expands past the limit without extracting it', async () => {
    await mountArchive({ '1.jpg': randomBytes(3 * MIB) });

    expect(() => extractEntry('1.jpg', MIB)).toThrow(ReleaseArchiveError);
    expect(sevenZip.FS.readdir(outDir)).toEqual(['.', '..']);
  });

  it('counts entries filed below the wanted name, which 7-Zip would extract with it', async () => {
    await mountArchive({ '1.jpg': 'small' }, { '1.jpg/bomb.jpg': randomBytes(3 * MIB) });

    expect(() => extractEntry('1.jpg', MIB)).toThrow(ReleaseArchiveError);
  });
});
