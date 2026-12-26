import { imageContentTypeFromExtension, imageContentTypeFromPath, sniffImageType } from './image-content-type';

describe('image content type helpers', () => {
  describe('imageContentTypeFromPath', () => {
    it('returns image/png for png file paths', () => {
      expect(imageContentTypeFromPath('/tmp/cover.png')).toBe('image/png');
    });

    it('returns image/webp for webp file paths', () => {
      expect(imageContentTypeFromPath('/tmp/cover.webp')).toBe('image/webp');
    });

    it('falls back to image/jpeg for unknown extensions', () => {
      expect(imageContentTypeFromPath('/tmp/cover.unknown')).toBe('image/jpeg');
    });
  });

  describe('imageContentTypeFromExtension', () => {
    it('normalizes extension case', () => {
      expect(imageContentTypeFromExtension('.PNG')).toBe('image/png');
    });

    it('returns image/jpeg for jpeg aliases', () => {
      expect(imageContentTypeFromExtension('.jpg')).toBe('image/jpeg');
      expect(imageContentTypeFromExtension('.jpeg')).toBe('image/jpeg');
    });
  });

  it('recognises raster formats by their first bytes and nothing that can carry markup', () => {
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from('GIF89a....'))).toBe('image/gif');
    expect(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(Buffer.from([0, 0, 1, 0, 1, 0]))).toBe('image/x-icon');
    expect(sniffImageType(Buffer.from('\0\0\0\x20ftypavif\0\0\0\0avifmif1'))).toBe('image/avif');
    expect(sniffImageType(Buffer.from('\0\0\0\x20ftypmif1\0\0\0\0mif1avif'))).toBe('image/avif');
    expect(sniffImageType(Buffer.from('\0\0\0\x20ftypisom\0\0\0\0isommp41'))).toBeNull();
    expect(sniffImageType(Buffer.from('<?xml version="1.0"?><svg/>'))).toBeNull();
  });
});
