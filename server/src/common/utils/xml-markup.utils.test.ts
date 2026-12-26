import { load } from 'cheerio';

import { loadXmlMarkup, XML_MAX_NESTING, XmlNestingError, xmlNestsDeeperThan } from './xml-markup.utils';

interface MarkupNode {
  type: string;
  children?: MarkupNode[];
}

const SOUP_PIECES = [
  ...['<', '>', '/', '!', '?', '-', '[', ']', '=', '"', "'", '&', ';', ' ', '\n', '\v', '\u00a0', 'a', 'b'],
  ...['<a>', '<b>', '</a>', '</b>', '<a/>', '<b ', '</', '<!--', '-->', '<![CDATA[', ']]>', '<?', '&#60;', '&#', '&amp;', ' x="', " x='", ' x='],
];
const SOUP_DOCUMENTS = 20_000;
const SOUP_LENGTH = 24;

function parsedDepth(node: MarkupNode): number {
  const below = Math.max(0, ...(node.children ?? []).map(parsedDepth));
  return node.type === 'root' || !node.children || node.type === 'cdata' ? below : below + 1;
}

function* markupSoup(): Generator<string> {
  let seed = 20_261_226;
  const next = (below: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return (seed >>> 8) % below;
  };
  for (let made = 0; made < SOUP_DOCUMENTS; made++) {
    yield Array.from({ length: 1 + next(SOUP_LENGTH) }, () => SOUP_PIECES[next(SOUP_PIECES.length)]).join('');
  }
}

describe('xmlNestsDeeperThan', () => {
  it('measures the depth the parser builds, whatever the markup', () => {
    const misjudged: string[] = [];
    for (const markup of markupSoup()) {
      const depth = parsedDepth(load(markup, { xml: true }).root()[0] as unknown as MarkupNode);
      if (xmlNestsDeeperThan(markup, depth) || (depth > 0 && !xmlNestsDeeperThan(markup, depth - 1))) misjudged.push(markup);
    }

    expect(misjudged).toEqual([]);
  });

  it.each([
    ['a comment', '<b><!--</b>-->'],
    ['an attribute', '<b x="</b>">'],
    ['an attribute with spaces around its equals sign', "<b x = '</b>'>"],
    ['a CDATA section', '<b><![CDATA[</b>]]>'],
    ['a processing instruction', '<b><?x </b?>'],
    ['the name of another element', '<b></b/>'],
  ])('is not fooled by a closing tag hidden in %s', (_place, piece) => {
    expect(xmlNestsDeeperThan(piece.repeat(20), 19)).toBe(true);
  });

  it('counts elements side by side as one level', () => {
    expect(xmlNestsDeeperThan('<p>one<br/>two</p>'.repeat(5_000), 2)).toBe(false);
  });

  it('closes line breaks left open when their paragraph closes', () => {
    expect(xmlNestsDeeperThan('<p>one<br>two<br>three</p>'.repeat(5_000), 3)).toBe(false);
  });
});

describe('loadXmlMarkup', () => {
  it('parses markup nested up to the limit', () => {
    const markup = '<b>'.repeat(XML_MAX_NESTING) + 'text' + '</b>'.repeat(XML_MAX_NESTING);

    expect(loadXmlMarkup(markup).root().text()).toBe('text');
  });

  it('refuses markup nested past the limit', () => {
    expect(() => loadXmlMarkup('<b>'.repeat(XML_MAX_NESTING + 1))).toThrow(XmlNestingError);
  });
});
