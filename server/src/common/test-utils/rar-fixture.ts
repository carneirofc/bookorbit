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

const RAR5_SIGNATURE = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
const RAR5_MIN_DICTIONARY_BYTES = 128 * 1024;
const RAR5_METHOD_NORMAL = 3;
const RAR5_UNIX_HOST = 1;
const RAR5_REGULAR_FILE = 0x20;

function varUint(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    const low = remaining % 128;
    remaining = Math.floor(remaining / 128);
    bytes.push(remaining > 0 ? low | 0x80 : low);
  } while (remaining > 0);
  return Buffer.from(bytes);
}

function rar5Header(...fields: (number | Buffer)[]): Buffer {
  const body = Buffer.concat(fields.map((field) => (typeof field === 'number' ? varUint(field) : field)));
  const sized = Buffer.concat([varUint(body.length), body]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32LE(crc32(sized));
  return Buffer.concat([checksum, sized]);
}

export function buildRar5DictionaryFixture(name: string, dictionaryBytes: number): Buffer {
  const compressed = Buffer.alloc(64, 0xaa);
  const compression = (RAR5_METHOD_NORMAL << 7) | (Math.log2(dictionaryBytes / RAR5_MIN_DICTIONARY_BYTES) << 10);
  const nameBytes = Buffer.from(name);
  const file = rar5Header(2, 2, compressed.length, 0, 1000, RAR5_REGULAR_FILE, compression, RAR5_UNIX_HOST, nameBytes.length, nameBytes);
  return Buffer.concat([RAR5_SIGNATURE, rar5Header(1, 0, 0), file, compressed, rar5Header(5, 0, 0)]);
}
