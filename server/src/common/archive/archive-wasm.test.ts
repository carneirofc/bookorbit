import { crc32 } from 'zlib';

import { getSevenZip, type SevenZipModule } from '../sevenzip';
import { buildRar5DictionaryFixture } from '../test-utils/rar-fixture';
import { withMemoryCeiling } from './archive-wasm';
import { openRarData } from './unrar';

const MIB = 1024 * 1024;
const SEVEN_ZIP_START_BYTES = 32;
const LZMA2_CODER = Buffer.from([0x21, 0x21, 0x01]);

function extractFirst(archive: Buffer) {
  return openRarData(Uint8Array.from(archive).buffer).then((extractor) => [...extractor.extract({ files: ['1.jpg'] }).files]);
}

function writeVirtualFile(sevenZip: SevenZipModule, path: string, data: Buffer): void {
  const file = sevenZip.FS.open(path, 'w+');
  sevenZip.FS.write(file, data, 0, data.length);
  sevenZip.FS.close(file);
}

function declareDictionary(archive: Buffer, property: number): Buffer {
  const headerAt = SEVEN_ZIP_START_BYTES + Number(archive.readBigUInt64LE(12));
  const coderAt = archive.indexOf(LZMA2_CODER, headerAt);
  archive.writeUInt8(property, coderAt + LZMA2_CODER.length);
  archive.writeUInt32LE(crc32(archive.subarray(headerAt)), 28);
  archive.writeUInt32LE(crc32(archive.subarray(12, SEVEN_ZIP_START_BYTES)), 8);
  return archive;
}

describe('archive WASM memory ceiling', () => {
  it('refuses a RAR that asks for a larger dictionary than the ceiling allows', async () => {
    await expect(extractFirst(buildRar5DictionaryFixture('1.jpg', 128 * MIB))).resolves.toHaveLength(1);
    await expect(extractFirst(buildRar5DictionaryFixture('1.jpg', 512 * MIB))).rejects.toThrow('Not enough memory');
  });

  it.each([
    { dictionary: '192 MiB', property: 31, extracted: true },
    { dictionary: '768 MiB', property: 35, extracted: false },
  ])('extracts a 7z that asks for a $dictionary dictionary: $extracted', async ({ property, extracted }) => {
    const sevenZip = await getSevenZip();
    const name = `page-${property}.txt`;
    writeVirtualFile(sevenZip, `/${name}`, Buffer.from('page'));
    sevenZip.callMain(['a', `/${property}.7z`, `/${name}`, '-m0=lzma2', '-mhc=off']);
    writeVirtualFile(sevenZip, '/crafted.7z', declareDictionary(Buffer.from(sevenZip.FS.readFile(`/${property}.7z`)), property));
    sevenZip.FS.mkdir(`/out-${property}`);

    sevenZip.callMain(['x', '/crafted.7z', `-o/out-${property}`, '-y']);

    expect(sevenZip.FS.readdir(`/out-${property}`).includes(name) && sevenZip.FS.readFile(`/out-${property}/${name}`).length === 4).toBe(extracted);
  });

  it('rejects a module whose memory it cannot limit', () => {
    expect(() => withMemoryCeiling(Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), MIB)).toThrow('no memory to limit');
  });
});
