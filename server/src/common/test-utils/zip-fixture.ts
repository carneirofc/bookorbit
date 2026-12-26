import { ZipArchive } from 'archiver';
import { createWriteStream } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { PassThrough } from 'stream';
import { finished } from 'stream/promises';

const CENTRAL_DIRECTORY_SIGNATURE = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
const UNCOMPRESSED_SIZE_OFFSET = 24;
const NAME_LENGTH_OFFSET = 28;
const NAME_OFFSET = 46;

export function fakeZipEntry(path: string, content: string | Buffer) {
  const bytes = Buffer.from(content);
  return { path, uncompressedSize: bytes.length, stream: () => new PassThrough().end(bytes) };
}

export async function writeZipFixture(filePath: string, entries: Record<string, string | Buffer>): Promise<void> {
  const output = createWriteStream(filePath);
  const archive = new ZipArchive({ zlib: { level: 1 } });
  archive.pipe(output);
  for (const [name, content] of Object.entries(entries)) archive.append(content, { name });
  await archive.finalize();
  await finished(output);
}

export async function understateZipEntrySize(filePath: string, entryName: string, declaredBytes: number): Promise<void> {
  const archive = await readFile(filePath);
  for (let at = archive.indexOf(CENTRAL_DIRECTORY_SIGNATURE); at !== -1; at = archive.indexOf(CENTRAL_DIRECTORY_SIGNATURE, at + 1)) {
    const nameLength = archive.readUInt16LE(at + NAME_LENGTH_OFFSET);
    if (archive.toString('utf-8', at + NAME_OFFSET, at + NAME_OFFSET + nameLength) !== entryName) continue;
    archive.writeUInt32LE(declaredBytes, at + UNCOMPRESSED_SIZE_OFFSET);
    await writeFile(filePath, archive);
    return;
  }
  throw new Error(`No central directory record for ${entryName}`);
}
