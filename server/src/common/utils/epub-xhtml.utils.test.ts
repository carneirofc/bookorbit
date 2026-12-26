import { parseEpubNavigation } from './epub-xhtml.utils';
import { XmlNestingError } from './xml-markup.utils';

function navigation(entries: string): Buffer {
  return Buffer.from(`<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${entries}</ol></nav></body></html>`);
}

describe('parseEpubNavigation', () => {
  it('reads nested entries', () => {
    const contents = navigation('<li><a href="one.xhtml">One</a><ol><li><a href="two.xhtml">Two</a></li></ol></li>');

    expect(parseEpubNavigation(contents, (href) => href)).toEqual([
      { label: 'One', href: 'one.xhtml', children: [{ label: 'Two', href: 'two.xhtml', children: undefined }] },
    ]);
  });

  it('refuses contents nested far past any real book', () => {
    expect(() => parseEpubNavigation(navigation('<nav>'.repeat(2_000)), (href) => href)).toThrow(XmlNestingError);
  });
});
