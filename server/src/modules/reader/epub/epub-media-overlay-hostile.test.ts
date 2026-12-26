import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { UnprocessableEntityException } from '@nestjs/common';
import { XMLParser } from 'fast-xml-parser';

import { writeZipFixture } from '../../../common/test-utils/zip-fixture';
import { buildEpubMediaOverlayPlaylistFromFile, MAX_NARRATION_CLIPS } from './epub-media-overlay';

const CONTAINER = '<container><rootfiles><rootfile full-path="OPS/content.opf"/></rootfiles></container>';
const CLIP = '<par><text src="chapter.xhtml#a"/><audio src="voice.mp3" clipBegin="0s" clipEnd="1s"/></par>';
const CLIPS_IN_OVERLAY = 1_000;

describe('chapters that share one narration overlay', () => {
  let directory: string;
  let bookPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'overlay-hostile-'));
    bookPath = join(directory, 'book.epub');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  async function writeBook(chapters: number): Promise<void> {
    const ids = Array.from({ length: chapters }, (_, index) => `chapter-${index}`);
    const items = ids.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml" media-overlay="overlay"/>`);
    await writeZipFixture(bookPath, {
      'META-INF/container.xml': CONTAINER,
      'OPS/content.opf': `<package><manifest><item id="overlay" href="overlay.smil" media-type="application/smil+xml"/>
<item id="voice" href="voice.mp3" media-type="audio/mpeg"/>${items.join('')}</manifest>
<spine>${ids.map((id) => `<itemref idref="${id}"/>`).join('')}</spine></package>`,
      'OPS/overlay.smil': `<smil><body>${CLIP.repeat(CLIPS_IN_OVERLAY)}</body></smil>`,
      'OPS/voice.mp3': 'voice',
    });
  }

  it('reads the overlay once for all of them', async () => {
    const chapters = 20;
    await writeBook(chapters);
    const parse = vi.spyOn(XMLParser.prototype, 'parse');

    const playlist = await buildEpubMediaOverlayPlaylistFromFile(bookPath, 1, 1);

    expect(parse.mock.calls.filter(([document]) => document.toString().startsWith('<smil>'))).toHaveLength(1);
    expect(playlist.items).toHaveLength(chapters * CLIPS_IN_OVERLAY);
    expect(playlist.sections).toHaveLength(chapters);
    expect(playlist.durationSeconds).toBe(chapters * CLIPS_IN_OVERLAY);
  });

  it('refuses a book that repeats it past any real narration', async () => {
    await writeBook(MAX_NARRATION_CLIPS / CLIPS_IN_OVERLAY + 1);

    const building = buildEpubMediaOverlayPlaylistFromFile(bookPath, 1, 1).then(({ items }) => `${items.length} clips`);

    await expect(building).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
