import { UnprocessableEntityException } from '@nestjs/common';
import type { Readable } from 'stream';
import type * as unzipper from 'unzipper';

import { MAX_CBZ_ENTRY_BYTES } from './cbz-zip-reader';

const MIB = 1024 * 1024;
const TAG_OPEN = 0x3c;

export const CONTAINER_XML_MAX_BYTES = MIB;
export const PACKAGE_DOCUMENT_MAX_BYTES = 16 * MIB;
export const CONTENT_DOCUMENT_MAX_BYTES = 8 * MIB;
export const CONTENT_DOCUMENT_MAX_TAGS = 150_000;
export const COVER_IMAGE_MAX_BYTES = MAX_CBZ_ENTRY_BYTES;
export const MARKUP_MAX_TAGS = 300_000;

type ZipEntry = Pick<unzipper.File, 'path' | 'uncompressedSize' | 'stream'>;

export class ZipEntryLimitError extends UnprocessableEntityException {}

export async function readZipEntry(entry: ZipEntry, maxBytes: number): Promise<Buffer> {
  if (entry.uncompressedSize > maxBytes) throw byteLimitError(entry, maxBytes);
  const { bytes, truncated } = await inflateUpTo(entry, maxBytes);
  if (truncated) throw byteLimitError(entry, maxBytes);
  return bytes;
}

export async function readZipEntryPrefix(entry: ZipEntry, maxBytes: number): Promise<Buffer> {
  return (await inflateUpTo(entry, maxBytes)).bytes;
}

export async function readZipMarkup(entry: ZipEntry, maxBytes: number, maxTags = MARKUP_MAX_TAGS): Promise<Buffer> {
  const bytes = await readZipEntry(entry, maxBytes);
  if (hasMoreTagsThan(bytes, maxTags)) {
    throw new ZipEntryLimitError(`ZIP entry ${entry.path} holds more than ${maxTags} tags`);
  }
  return bytes;
}

export function readContentDocument(entry: ZipEntry): Promise<Buffer> {
  return readZipMarkup(entry, CONTENT_DOCUMENT_MAX_BYTES, CONTENT_DOCUMENT_MAX_TAGS);
}

function byteLimitError(entry: ZipEntry, maxBytes: number): ZipEntryLimitError {
  return new ZipEntryLimitError(`ZIP entry ${entry.path} exceeds the ${maxBytes} byte limit`);
}

function hasMoreTagsThan(bytes: Buffer, limit: number): boolean {
  let tags = 0;
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] === TAG_OPEN && ++tags > limit) return true;
  }
  return false;
}

function inflateUpTo(entry: ZipEntry, maxBytes: number): Promise<{ bytes: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const stream = entry.stream();
    const chunks: Buffer[] = [];
    let size = 0;
    let inflater: Readable | undefined;

    const finishEarlySoTheArchiveCloses = () => {
      stream.off('data', collect);
      inflater?.unpipe(stream);
      inflater?.destroy();
      stream.end();
      stream.resume();
    };
    const collect = (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size <= maxBytes) return;
      finishEarlySoTheArchiveCloses();
      resolve({ bytes: Buffer.concat(chunks, maxBytes), truncated: true });
    };

    stream.once('pipe', (source: Readable) => {
      inflater = source;
    });
    stream.on('error', (error: Error) => {
      finishEarlySoTheArchiveCloses();
      reject(error);
    });
    stream.once('end', () => resolve({ bytes: Buffer.concat(chunks, size), truncated: false }));
    stream.on('data', collect);
  });
}
