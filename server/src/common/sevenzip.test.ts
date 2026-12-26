import { getSevenZip } from './sevenzip';

describe('the 7z module the whole server shares', () => {
  it('still works after more archives than its stack has room for', async () => {
    const sevenZip = await getSevenZip();
    sevenZip.FS.mkdir('/pages');
    sevenZip.FS.close(sevenZip.FS.open('/pages/001.jpg', 'w+'));
    sevenZip.callMain(['a', '/comic.7z', '/pages/001.jpg', '-y']);

    for (let opened = 0; opened < 500; opened++) sevenZip.callMain(['l', '-slt', '-t7z', '/comic.7z']);
    sevenZip.callMain(['x', '/comic.7z', '-o/out', '-y']);

    expect(sevenZip.FS.readdir('/out')).toContain('001.jpg');
  });

  it('is replaced after an archive it failed on, because each failure leaves memory behind', async () => {
    const failed = await getSevenZip();
    failed.FS.close(failed.FS.open('/page.jpg', 'w+'));
    failed.callMain(['a', '/locked.7z', '/page.jpg', '-y', '-psecret', '-mhe=on']);
    expect(await getSevenZip()).toBe(failed);

    expect(() => failed.callMain(['l', '-t7z', '-p', '/locked.7z'])).toThrow();

    expect(await getSevenZip()).not.toBe(failed);
  });
});
