import { closeSync } from 'fs';
import type { Extractor } from 'node-unrar-js';

import { tooManyEntries } from './archive-expansion';
import { loadArchiveWasm } from './archive-wasm';
import { ARCHIVE_BOUNDS } from './release-archive';

type Unrar = typeof import('node-unrar-js');
type RarReader<Content = never> = Pick<Extractor<Content>, 'getFileList' | 'extract'>;

let wasmBinary: Promise<ArrayBuffer> | null = null;

function limitedUnrar(): Promise<ArrayBuffer> {
  wasmBinary ??= loadArchiveWasm('node-unrar-js/dist/js/unrar.wasm').catch((error: unknown) => {
    wasmBinary = null;
    throw error;
  });
  return wasmBinary;
}

export async function openRarFile(options: Parameters<Unrar['createExtractorFromFile']>[0]): Promise<RarReader> {
  const { createExtractorFromFile } = await import('node-unrar-js');
  return releasedAfterUse(await createExtractorFromFile({ ...options, wasmBinary: await limitedUnrar() }));
}

export async function openRarData(data: ArrayBuffer): Promise<RarReader<Uint8Array>> {
  const { createExtractorFromData } = await import('node-unrar-js');
  return releasedAfterUse(await createExtractorFromData({ data, wasmBinary: await limitedUnrar() }));
}

function releasedAfterUse<Content>(extractor: Extractor<Content>): RarReader<Content> {
  return {
    getFileList: () => {
      const list = extractor.getFileList();
      return { ...list, fileHeaders: withinEntryLimit(releasing(extractor, list.fileHeaders)) };
    },
    extract: (options) => {
      const extraction = extractor.extract(options);
      return { ...extraction, files: releasing(extractor, extraction.files) };
    },
  };
}

function* withinEntryLimit<Entry>(entries: Iterable<Entry>): Generator<Entry> {
  let count = 0;
  for (const entry of entries) {
    count += 1;
    if (count > ARCHIVE_BOUNDS.maxEntries) throw tooManyEntries();
    yield entry;
  }
}

function* releasing<Entry>(extractor: object, entries: Iterable<Entry>): Generator<Entry> {
  try {
    yield* entries;
  } finally {
    closeAbandonedArchive(extractor);
    closeAbandonedFiles(extractor);
  }
}

function closeAbandonedArchive(extractor: object): void {
  if (!('_archive' in extractor) || !extractor._archive) return;
  if ('closeArc' in extractor && typeof extractor.closeArc === 'function') Reflect.apply(extractor.closeArc, extractor, []);
}

function closeAbandonedFiles(extractor: object): void {
  if (!('fileMap' in extractor) || !extractor.fileMap) return;
  for (const descriptor of Object.keys(extractor.fileMap)) closeSync(Number(descriptor));
}
