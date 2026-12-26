import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

import { createSevenZipTempId, getSevenZip } from '../sevenzip';
import { ARCHIVE_BOUNDS, extractReleaseArchive, ReleaseArchiveError } from './release-archive';

/**
 * The 7z path plans against sizes read from the expanded tree rather than against its contents,
 * which is a claim about a real WASM filesystem. The rest of the 7z coverage stands on a fake one,
 * so this is the test that would catch the fake and the real module disagreeing.
 */
describe('extractReleaseArchive against the real 7z module', () => {
  let workspace: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'bookorbit-7z-real-'));
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  /** Built by the same module that reads it, because nothing else here can produce a 7z. */
  async function buildSevenZip(files: Record<string, string>): Promise<string> {
    const sevenZip = await getSevenZip();
    const root = `/${createSevenZipTempId('build')}`;
    sevenZip.FS.mkdir(root);
    for (const [name, contents] of Object.entries(files)) {
      const segments = name.split('/');
      for (let depth = 1; depth < segments.length; depth++) {
        try {
          sevenZip.FS.mkdir(`${root}/${segments.slice(0, depth).join('/')}`);
        } catch {
          // already there
        }
      }
      const fd = sevenZip.FS.open(`${root}/${name}`, 'w+');
      const bytes = new TextEncoder().encode(contents);
      sevenZip.FS.write(fd, bytes, 0, bytes.length);
      sevenZip.FS.close(fd);
    }

    sevenZip.callMain(['a', `${root}/release.7z`, `${root}/*`, '-y']);
    const archive = join(workspace, 'release.7z');
    await writeFile(archive, sevenZip.FS.readFile(`${root}/release.7z`));
    return archive;
  }

  it('expands a real archive, folders and all', async () => {
    const archive = await buildSevenZip({ 'Dune.epub': 'book bytes', 'art/cover.jpg': 'image bytes' });
    const target = join(workspace, 'out');

    await extractReleaseArchive(archive, '7z', target);

    expect(await readFile(join(target, 'Dune.epub'), 'utf8')).toBe('book bytes');
    expect(await readFile(join(target, 'art', 'cover.jpg'), 'utf8')).toBe('image bytes');
  });

  describe('an archive past its bounds', () => {
    const MIB = 1024 * 1024;

    async function commandsRunOn(archive: string): Promise<{ refusal: unknown; commands: string[] }> {
      const sevenZip = await getSevenZip();
      const commands: string[] = [];
      const callMain = sevenZip.callMain.bind(sevenZip);
      const run = vi.spyOn(sevenZip, 'callMain').mockImplementation((args) => {
        commands.push(args[0]);
        callMain(args);
      });
      try {
        const refusal: unknown = await extractReleaseArchive(archive, '7z', join(workspace, 'out')).catch((error: unknown) => error);
        return { refusal, commands };
      } finally {
        run.mockRestore();
      }
    }

    it('is refused before it is expanded when it is compressed like a bomb', async () => {
      const archive = await buildSevenZip({ 'Dune.epub': '0'.repeat(16 * MIB) });

      const { refusal, commands } = await commandsRunOn(archive);

      expect(refusal).toBeInstanceOf(ReleaseArchiveError);
      expect(commands).toEqual(['l']);
    });

    it('is refused before it is expanded when its files would not fit in memory', async () => {
      const archive = await buildSevenZip({ 'Dune.epub': 'book bytes' });
      const bounds = ARCHIVE_BOUNDS as { maxSevenZipExpandedBytes: number };
      const usual = bounds.maxSevenZipExpandedBytes;
      bounds.maxSevenZipExpandedBytes = 4;
      try {
        const { refusal, commands } = await commandsRunOn(archive);

        expect(refusal).toBeInstanceOf(ReleaseArchiveError);
        expect(commands).toEqual(['l']);
      } finally {
        bounds.maxSevenZipExpandedBytes = usual;
      }
    });
  });
});
