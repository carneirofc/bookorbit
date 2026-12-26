import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { ReleaseArchiveError } from '../../../common/archive/release-archive';
import { getSevenZip } from '../../../common/sevenzip';
import { writeSevenZipFixture } from '../../../common/test-utils/sevenzip-fixture';
import { cb7PagePath, extractCb7ToDisk, removeCb7Extraction } from './cb7-disk-extraction';

describe('cb7PagePath', () => {
  it('keeps nested pages inside the private extraction directory', () => {
    expect(cb7PagePath('/tmp/bookorbit-cb7-test', 'chapter/001.jpg')).toBe('/tmp/bookorbit-cb7-test/chapter/001.jpg');
  });

  it.each(['../outside.jpg', '/tmp/outside.jpg'])('rejects an extracted page path outside the private directory: %s', (path) => {
    expect(() => cb7PagePath('/tmp/bookorbit-cb7-test', path)).toThrow('CB7 page escaped its extraction directory');
  });
});

describe('extractCb7ToDisk', () => {
  let workspace: string;
  let comicPath: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cb7-disk-extraction-'));
    comicPath = join(workspace, 'comic.cb7');
    vi.stubEnv('TMPDIR', workspace);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  });

  it('announces the expanded size before writing the pages', async () => {
    await writeSevenZipFixture(comicPath, { 'ch1/001.jpg': 'page one', 'ch1/002.jpg': 'page two' });
    const reserve = vi.fn().mockResolvedValue(undefined);

    const extracted = await extractCb7ToDisk(comicPath, reserve);

    expect(reserve).toHaveBeenCalledExactlyOnceWith(16);
    expect(extracted.pages).toEqual(['ch1/001.jpg', 'ch1/002.jpg']);
    await removeCb7Extraction(extracted.dir);
  });

  it('refuses an archive that expands far beyond its size without extracting it', async () => {
    await writeSevenZipFixture(comicPath, { '001.jpg': Buffer.alloc(16 * 1024 * 1024) });
    const callMain = vi.spyOn(await getSevenZip(), 'callMain');

    await expect(extractCb7ToDisk(comicPath, () => Promise.resolve())).rejects.toBeInstanceOf(ReleaseArchiveError);

    expect(callMain.mock.calls.flat(2)).not.toContain('x');
    await expect(readdir(workspace)).resolves.toEqual(['comic.cb7']);
  });
});
