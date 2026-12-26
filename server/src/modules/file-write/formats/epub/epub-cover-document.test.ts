import { XmlNestingError } from '../../../../common/utils/xml-markup.utils';
import { coverDocumentImageHrefs, patchCoverDocument } from './epub-cover-document';

const COVER_PAGE = '<html><body><img src="old.jpg"/></body></html>';

describe('cover documents', () => {
  it('finds and replaces the image of a cover page', () => {
    expect(coverDocumentImageHrefs(COVER_PAGE)).toEqual(['old.jpg']);
    expect(patchCoverDocument(COVER_PAGE, 'old.jpg', 'new.jpg', undefined)).toBe('<html><body><img src="new.jpg"/></body></html>');
  });

  it('refuses a cover page nested far past any real book', () => {
    expect(() => coverDocumentImageHrefs('<b>'.repeat(2_000) + COVER_PAGE)).toThrow(XmlNestingError);
  });
});
