import { crc32 } from 'zlib';

const SIGNATURE = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
const METHOD_STORED = 0x30;
const FLAG_HAS_DATA = 0x8000;
const FLAG_LARGE_SIZES = 0x100;
const FIXED_FILE_HEADER_BYTES = 38;

export interface RarFixtureEntry {
  name: string;
  data: string | Buffer;
  declaredBytes?: number;
}

function sealHeader(body: Buffer): Buffer {
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc32(body) & 0xffff);
  return Buffer.concat([checksum, body]);
}

function plainHeader(type: number, bodyBytes: number, flags = 0): Buffer {
  const body = Buffer.alloc(bodyBytes);
  body.writeUInt8(type, 0);
  body.writeUInt16LE(flags, 1);
  body.writeUInt16LE(bodyBytes + 2, 3);
  return sealHeader(body);
}

function fileRecord({ name, data, declaredBytes }: RarFixtureEntry): Buffer {
  const bytes = Buffer.from(data);
  const declared = declaredBytes ?? bytes.length;
  const nameBytes = Buffer.from(name);
  const header = Buffer.alloc(FIXED_FILE_HEADER_BYTES + nameBytes.length);
  header.writeUInt8(0x74, 0);
  header.writeUInt16LE(FLAG_HAS_DATA | FLAG_LARGE_SIZES, 1);
  header.writeUInt16LE(header.length + 2, 3);
  header.writeUInt32LE(bytes.length, 5);
  header.writeUInt32LE(declared % 2 ** 32, 9);
  header.writeUInt8(3, 13);
  header.writeUInt32LE(crc32(bytes), 14);
  header.writeUInt32LE(0x5a8b0000, 18);
  header.writeUInt8(29, 22);
  header.writeUInt8(METHOD_STORED, 23);
  header.writeUInt16LE(nameBytes.length, 24);
  header.writeUInt32LE(0x81a4, 26);
  header.writeUInt32LE(Math.floor(declared / 2 ** 32), 34);
  nameBytes.copy(header, FIXED_FILE_HEADER_BYTES);
  return Buffer.concat([sealHeader(header), bytes]);
}

export function buildRarFixture(entries: RarFixtureEntry[]): Buffer {
  return Buffer.concat([SIGNATURE, plainHeader(0x73, 11), ...entries.map(fileRecord), plainHeader(0x7b, 5, 0x4000)]);
}
