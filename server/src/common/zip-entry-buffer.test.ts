import { UnprocessableEntityException } from '@nestjs/common';
import { mkdtemp, readdir, readlink, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import * as unzipper from 'unzipper';

import { understateZipEntrySize, writeZipFixture } from './test-utils/zip-fixture';
import { MARKUP_MAX_TAGS, readZipEntry, readZipEntryPrefix, readZipMarkup, ZipEntryLimitError } from './zip-entry-buffer';

const LIMIT = 256 * 1024;

describe('zip-entry-buffer', () => {
  let directory: string;
  let archivePath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'zip-entry-buffer-'));
    archivePath = join(directory, 'book.epub');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function openEntry(content: string | Buffer, declaredBytes?: number): Promise<unzipper.File> {
    await writeZipFixture(archivePath, { entry: content });
    if (declaredBytes !== undefined) await understateZipEntrySize(archivePath, 'entry', declaredBytes);
    return (await unzipper.Open.file(archivePath)).files[0];
  }

  async function descriptorsOnArchive(): Promise<number> {
    const descriptors = await readdir('/proc/self/fd');
    const targets = await Promise.all(descriptors.map((descriptor) => readlink(`/proc/self/fd/${descriptor}`).catch(() => null)));
    return targets.filter((target) => target === archivePath).length;
  }

  it('returns the bytes of an entry that ends exactly at the limit', async () => {
    const content = Buffer.alloc(LIMIT, 'a');

    await expect(readZipEntry(await openEntry(content), LIMIT)).resolves.toEqual(content);
  });

  it('refuses a declared size over the limit before inflating anything', async () => {
    const entry = await openEntry(Buffer.alloc(LIMIT + 1));
    const stream = vi.spyOn(entry, 'stream');

    await expect(readZipEntry(entry, LIMIT)).rejects.toBeInstanceOf(ZipEntryLimitError);
    expect(stream).not.toHaveBeenCalled();
  });

  it('refuses an entry that inflates past the limit while declaring less', async () => {
    const entry = await openEntry(Buffer.alloc(LIMIT * 40), 10);
    expect(entry.uncompressedSize).toBe(10);

    await expect(readZipEntry(entry, LIMIT)).rejects.toBeInstanceOf(ZipEntryLimitError);
  });

  it.skipIf(process.platform !== 'linux')('closes the archive after refusing an entry', async () => {
    const entry = await openEntry(Buffer.alloc(LIMIT * 40), 10);

    for (let attempt = 0; attempt < 5; attempt++) await readZipEntry(entry, LIMIT).catch(() => undefined);

    await vi.waitFor(async () => expect(await descriptorsOnArchive()).toBe(0));
  });

  it('returns only the first bytes of a longer entry when a prefix is asked for', async () => {
    const entry = await openEntry(Buffer.concat([Buffer.from('front matter'), Buffer.alloc(LIMIT * 4)]), 10);

    const prefix = await readZipEntryPrefix(entry, LIMIT);

    expect(prefix).toHaveLength(LIMIT);
    expect(prefix.toString('utf-8', 0, 12)).toBe('front matter');
  });

  it('refuses markup whose tag count would exhaust the parser within the byte limit', async () => {
    const dense = '<b/>'.repeat(MARKUP_MAX_TAGS + 1);

    await expect(readZipMarkup(await openEntry(dense), dense.length)).rejects.toBeInstanceOf(ZipEntryLimitError);
  });

  it('blames the file, not the server, when a request asks for a refused entry', async () => {
    const refusal: unknown = await readZipEntry(await openEntry(Buffer.alloc(LIMIT + 1)), LIMIT).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(UnprocessableEntityException);
  });

  it('accepts markup up to the tag limit', async () => {
    const markup = '<b/>'.repeat(MARKUP_MAX_TAGS);

    await expect(readZipMarkup(await openEntry(markup), markup.length)).resolves.toHaveLength(markup.length);
  });
});
