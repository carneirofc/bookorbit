import { execFile } from 'child_process';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

import { localToolEnv } from '../../../common/utils/child-process-env';

const execFileAsync = promisify(execFile);
// Rendering a page can spin on a crafted PDF; bound it so it cannot hang a worker.
const PDFTOPPM_TIMEOUT_MS = 30_000;
const FIRST_PAGE = ['-f', '1', '-l', '1'];
const PDF_COVER_DPI = 150;
const PDF_POINTS_PER_INCH = 72;
const PDF_COVER_MAX_EDGE_PX = 2400;

async function renderEdge(absolutePath: string): Promise<number> {
  const info = await execFileAsync('pdfinfo', [...FIRST_PAGE, absolutePath], {
    env: { ...localToolEnv(), LC_ALL: 'C' },
    timeout: 5_000,
  }).catch(() => null);
  const size = info?.stdout.match(/^Page\s+1\s+size:\s+(\d+(?:\.\d+)?)\s+x\s+(\d+(?:\.\d+)?)\s+pts\b/m);
  if (!size) return PDF_COVER_MAX_EDGE_PX;

  // Keep the old rendering resolution for ordinary pages. Poppler still caps its output if the reported size is wrong.
  const longestEdge = (Math.max(Number(size[1]), Number(size[2])) * PDF_COVER_DPI) / PDF_POINTS_PER_INCH;
  return Math.min(PDF_COVER_MAX_EDGE_PX, Math.max(1, Math.ceil(longestEdge)));
}

export async function extractPdfCover(absolutePath: string): Promise<Buffer | null> {
  const tmpDir = await mkdtemp(join(tmpdir(), 'pdf-cover-'));
  const outPrefix = join(tmpDir, 'cover');

  try {
    const edge = await renderEdge(absolutePath);
    await execFileAsync('pdftoppm', ['-jpeg', '-singlefile', '-cropbox', '-scale-to', String(edge), ...FIRST_PAGE, absolutePath, outPrefix], {
      env: localToolEnv(),
      timeout: PDFTOPPM_TIMEOUT_MS,
    });
    return await readFile(`${outPrefix}.jpg`);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}
