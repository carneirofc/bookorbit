import type { SevenZipModule } from '../sevenzip';
import { readSevenZipOutput } from '../sevenzip-output';
import { ARCHIVE_BOUNDS, ReleaseArchiveError } from './release-archive';

const ENTRIES_SEPARATOR = '----------';
const PATH_FIELD = 'Path = ';
const SIZE_FIELD = 'Size = ';
const RATIO_CHECK_MIN_BYTES = 1024 * 1024;

export interface ArchiveExpansion {
  entryCount: number;
  expandedBytes: number;
  archiveBytes: number;
}

export interface RarEntry {
  name: string;
  unpSize: number;
}

export interface SevenZipEntry {
  path: string;
  sizeBytes: number;
}

export interface SevenZipEntryExtraction {
  archivePath: string;
  archiveBytes: number;
  outDir: string;
  entryPath: string;
  maxBytes: number;
}

export function assertArchiveExpansion({ entryCount, expandedBytes, archiveBytes }: ArchiveExpansion): void {
  if (entryCount > ARCHIVE_BOUNDS.maxEntries) throw tooManyEntries();
  if (expandedBytes > ARCHIVE_BOUNDS.maxTotalBytes) throw new ReleaseArchiveError('The archive expands to more than BookOrbit will extract');
  if (expandedBytes > RATIO_CHECK_MIN_BYTES && expandedBytes > archiveBytes * ARCHIVE_BOUNDS.maxCompressionRatio) {
    throw new ReleaseArchiveError('The archive is compressed far beyond what a book is, and was not extracted');
  }
}

export function totalSevenZipBytes(entries: readonly SevenZipEntry[]): number {
  return entries.reduce((total, entry) => total + entry.sizeBytes, 0);
}

export function assertRarExpansion(entries: readonly RarEntry[], archiveBytes: number): void {
  const expandedBytes = entries.reduce((total, entry) => total + entry.unpSize, 0);
  assertArchiveExpansion({ entryCount: entries.length, expandedBytes, archiveBytes });
}

export function oversizedRarNames(entries: readonly RarEntry[], maxBytes: number): Set<string> {
  return new Set(entries.filter((entry) => entry.unpSize > maxBytes).map((entry) => entry.name));
}

export function listSevenZipEntries(sevenZip: SevenZipModule, archivePath: string): SevenZipEntry[] {
  const entries: SevenZipEntry[] = [];
  let listing = false;
  let truncated = false;
  let path: string | null = null;

  readSevenZipOutput(
    () => sevenZip.callMain(['l', '-slt', '-t7z', '-p', archivePath]),
    (line) => {
      if (line === ENTRIES_SEPARATOR) listing = true;
      else if (!listing || truncated) return;
      else if (line.startsWith(PATH_FIELD)) path = line.slice(PATH_FIELD.length);
      else if (line.startsWith(SIZE_FIELD) && path !== null) {
        entries.push({ path, sizeBytes: parseSize(line.slice(SIZE_FIELD.length)) });
        path = null;
        truncated = entries.length > ARCHIVE_BOUNDS.maxEntries;
      }
    },
  );

  if (truncated) throw tooManyEntries();
  return entries;
}

export function extractSevenZipEntry(
  sevenZip: SevenZipModule,
  entries: readonly SevenZipEntry[],
  { archivePath, archiveBytes, outDir, entryPath, maxBytes }: SevenZipEntryExtraction,
): void {
  assertArchiveExpansion({ entryCount: entries.length, expandedBytes: totalSevenZipBytes(entries), archiveBytes });
  const matched = entries.filter(({ path }) => path === entryPath || path.startsWith(`${entryPath}/`));
  if (totalSevenZipBytes(matched) > maxBytes) {
    throw new ReleaseArchiveError('The archive contains a file larger than BookOrbit will extract');
  }
  sevenZip.callMain(['e', '-t7z', '-spd', '-p', `-o${outDir}`, '-y', archivePath, '--', entryPath]);
}

function parseSize(value: string): number {
  return /^\d+$/.test(value) ? Number(value) : Number.POSITIVE_INFINITY;
}

export function tooManyEntries(): ReleaseArchiveError {
  return new ReleaseArchiveError(`The archive contains more than ${ARCHIVE_BOUNDS.maxEntries} files`);
}
