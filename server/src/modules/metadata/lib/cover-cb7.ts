import { readFile } from 'fs/promises';
import { posix } from 'path';

import { extractSevenZipEntry, listSevenZipEntries } from '../../../common/archive/archive-expansion';
import { getSevenZip } from '../../../common/sevenzip';
import { COVER_IMAGE_MAX_BYTES } from '../../../common/zip-entry-buffer';
import { compareArchiveEntryNames, isArchiveImageFile } from './archive-image-utils';
import { cleanupSevenZipArtifacts, createSevenZipTempId, type SevenZipInstance } from './sevenzip-vfs';

const { basename } = posix;

export async function extractCb7Cover(absolutePath: string): Promise<Buffer | null> {
  let sz: SevenZipInstance | null = null;
  let archivePath: string | null = null;
  let outDir: string | null = null;

  try {
    sz = await getSevenZip();
    const buf = await readFile(absolutePath);

    // Use a unique ID to avoid VFS path collisions between concurrent requests.
    const id = createSevenZipTempId('cover');
    archivePath = `/${id}`;
    outDir = `/${id}_out`;

    const fd = sz.FS.open(archivePath, 'w+');
    sz.FS.write(fd, buf, 0, buf.length);
    sz.FS.close(fd);

    try {
      sz.FS.mkdir(outDir);
    } catch {
      // already exists
    }

    const entries = listSevenZipEntries(sz, archivePath);
    const [cover] = entries
      .filter((entry) => isArchiveImageFile(entry.path) && entry.sizeBytes <= COVER_IMAGE_MAX_BYTES)
      .sort((a, b) => compareArchiveEntryNames(basename(a.path), basename(b.path)));
    if (!cover) return null;

    const extraction = { archivePath, archiveBytes: buf.length, outDir, entryPath: cover.path, maxBytes: COVER_IMAGE_MAX_BYTES };
    extractSevenZipEntry(sz, entries, extraction);
    return Buffer.from(sz.FS.readFile(`${outDir}/${basename(cover.path)}`));
  } catch {
    return null;
  } finally {
    if (sz && archivePath && outDir) {
      cleanupSevenZipArtifacts(sz, archivePath, outDir);
    }
  }
}
