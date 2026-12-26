import { createRequire } from 'node:module';
import { readFile } from 'fs/promises';

const WASM_PAGE_BYTES = 64 * 1024;
const WASM_HEADER_BYTES = 8;
const MEMORY_SECTION_ID = 5;
const HAS_MAXIMUM_FLAG = 1;

export const ARCHIVE_WASM_MAX_MEMORY_BYTES = 512 * 1024 * 1024;

export async function loadArchiveWasm(modulePath: string): Promise<ArrayBuffer> {
  return withMemoryCeiling(await readFile(createRequire(__filename).resolve(modulePath)), ARCHIVE_WASM_MAX_MEMORY_BYTES);
}

export function withMemoryCeiling(wasm: Uint8Array, maxBytes: number): ArrayBuffer {
  const limited = Uint8Array.from(wasm);
  let at = WASM_HEADER_BYTES;
  while (at < limited.length) {
    const sectionId = limited[at];
    const [sectionBytes, body] = readVarUint(limited, at + 1);
    if (sectionId === MEMORY_SECTION_ID) {
      lowerDeclaredMaximum(limited, body, maxBytes / WASM_PAGE_BYTES);
      return limited.buffer;
    }
    at = body + sectionBytes;
  }
  throw new Error('The archive WASM module declares no memory to limit');
}

function lowerDeclaredMaximum(wasm: Uint8Array, memorySection: number, maxPages: number): void {
  const [, flagsAt] = readVarUint(wasm, memorySection);
  if (wasm[flagsAt] !== HAS_MAXIMUM_FLAG) throw new Error('The archive WASM module declares no memory maximum to lower');
  const [, maximumAt] = readVarUint(wasm, flagsAt + 1);
  const [, end] = readVarUint(wasm, maximumAt);
  let remaining = maxPages;
  for (let i = maximumAt; i < end; i++) {
    wasm[i] = (remaining & 0x7f) | (i < end - 1 ? 0x80 : 0);
    remaining >>>= 7;
  }
}

function readVarUint(bytes: Uint8Array, start: number): [value: number, next: number] {
  let value = 0;
  let scale = 1;
  let at = start;
  let byte: number;
  do {
    byte = bytes[at++];
    value += (byte & 0x7f) * scale;
    scale *= 128;
  } while (byte & 0x80);
  return [value, at];
}
