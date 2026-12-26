import { writeFile } from 'fs/promises';

import { createSevenZipTempId, getSevenZip, type SevenZipModule } from '../sevenzip';

function writeVfsFile(sevenZip: SevenZipModule, path: string, content: string | Buffer): void {
  const bytes = Buffer.from(content);
  const descriptor = sevenZip.FS.open(path, 'w+');
  sevenZip.FS.write(descriptor, bytes, 0, bytes.length);
  sevenZip.FS.close(descriptor);
}

function makeParentFolders(sevenZip: SevenZipModule, root: string, name: string): void {
  const folders = name.split('/').slice(0, -1);
  for (let depth = 1; depth <= folders.length; depth++) {
    try {
      sevenZip.FS.mkdir(`${root}/${folders.slice(0, depth).join('/')}`);
    } catch {
      continue;
    }
  }
}

export async function writeSevenZipFixture(filePath: string, ...layers: Record<string, string | Buffer>[]): Promise<void> {
  const sevenZip = await getSevenZip();
  const archive = `/${createSevenZipTempId('fixture')}.7z`;
  for (const files of layers) {
    const root = `/${createSevenZipTempId('fixture')}`;
    sevenZip.FS.mkdir(root);
    for (const [name, content] of Object.entries(files)) {
      makeParentFolders(sevenZip, root, name);
      writeVfsFile(sevenZip, `${root}/${name}`, content);
    }
    sevenZip.callMain(['a', archive, `${root}/*`, '-y', '-mx=1']);
  }
  await writeFile(filePath, sevenZip.FS.readFile(archive));
  sevenZip.FS.unlink(archive);
}
