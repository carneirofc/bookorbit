import { loadArchiveWasm } from './archive-wasm';

type Unrar = typeof import('node-unrar-js');

let wasmBinary: Promise<ArrayBuffer> | null = null;

function limitedUnrar(): Promise<ArrayBuffer> {
  wasmBinary ??= loadArchiveWasm('node-unrar-js/dist/js/unrar.wasm').catch((error: unknown) => {
    wasmBinary = null;
    throw error;
  });
  return wasmBinary;
}

export async function openRarFile(options: Parameters<Unrar['createExtractorFromFile']>[0]): ReturnType<Unrar['createExtractorFromFile']> {
  const { createExtractorFromFile } = await import('node-unrar-js');
  return createExtractorFromFile({ ...options, wasmBinary: await limitedUnrar() });
}

export async function openRarData(data: ArrayBuffer): ReturnType<Unrar['createExtractorFromData']> {
  const { createExtractorFromData } = await import('node-unrar-js');
  return createExtractorFromData({ data, wasmBinary: await limitedUnrar() });
}
