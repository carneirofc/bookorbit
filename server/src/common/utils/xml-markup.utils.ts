import { load, type CheerioAPI } from 'cheerio';

export const XML_MAX_NESTING = 1_000;

const CLOSING_TAG = /<\/[ \n\t\f\r]*([^ \n\t\f\r/>][^ \n\t\f\r>]*)?[^>]*>?/y;
const TAG_NAME = /[^ \n\t\f\r/>]+/y;
const BETWEEN_ATTRIBUTES = /[ \n\t\f\r/]*/y;
const ATTRIBUTE = /[^ \n\t\f\r/>][^ \n\t\f\r/>=]*(?:[ \n\t\f\r]*=[ \n\t\f\r]*(?:"[^"]*"?|'[^']*'?|[^ \n\t\f\r>"'][^ \n\t\f\r>]*)?)?/y;

type XmlParserOptions = Extract<NonNullable<NonNullable<Parameters<typeof load>[1]>['xml']>, object>;

export class XmlNestingError extends Error {}

export function loadXmlMarkup(xml: string, options: XmlParserOptions = {}): CheerioAPI {
  if (xmlNestsDeeperThan(xml, XML_MAX_NESTING)) throw new XmlNestingError(`Markup is nested more than ${XML_MAX_NESTING} elements deep`);
  return load(xml, { xml: options });
}

export function xmlNestsDeeperThan(xml: string, maxDepth: number): boolean {
  const openElements: string[] = [];
  for (let at = xml.indexOf('<'); at !== -1;) {
    const nonElementEnd = endOfNonElement(xml, at);
    if (nonElementEnd !== null) {
      at = xml.indexOf('<', nonElementEnd);
      continue;
    }
    if (xml[at + 1] === '/') {
      const closing = matchAt(CLOSING_TAG, xml, at);
      const opened = closing?.[1] ? openElements.lastIndexOf(closing[1]) : -1;
      if (opened !== -1) openElements.length = opened;
      at = xml.indexOf('<', CLOSING_TAG.lastIndex);
      continue;
    }
    const name = matchAt(TAG_NAME, xml, at + 1)?.[0];
    if (name === undefined) {
      at = xml.indexOf('<', at + 1);
      continue;
    }
    const { end, selfClosing } = endOfOpeningTag(xml, TAG_NAME.lastIndex);
    if (end > xml.length) return false;
    if (openElements.length === maxDepth) return true;
    if (!selfClosing) openElements.push(name);
    at = xml.indexOf('<', end);
  }
  return false;
}

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

function endAfter(xml: string, terminator: string, from: number): number {
  const found = xml.indexOf(terminator, from);
  return found === -1 ? xml.length : found + terminator.length;
}

function endOfNonElement(xml: string, at: number): number | null {
  if (xml.startsWith('<!--', at)) return endAfter(xml, '-->', at + 2);
  if (xml.startsWith('<![CDATA[', at)) return endAfter(xml, ']]>', at + 9);
  if (xml.startsWith('<!-', at)) return endAfter(xml, '>', at + 4);
  if (xml.startsWith('<!', at)) return endAfter(xml, '>', at + 3);
  return xml.startsWith('<?', at) ? endAfter(xml, '>', at + 2) : null;
}

function endOfOpeningTag(xml: string, from: number): { end: number; selfClosing: boolean } {
  let at = from;
  for (;;) {
    const between = matchAt(BETWEEN_ATTRIBUTES, xml, at)?.[0] ?? '';
    at += between.length;
    if (at >= xml.length || xml[at] === '>') return { end: at + 1, selfClosing: between.includes('/') };
    at += matchAt(ATTRIBUTE, xml, at)?.[0].length ?? 1;
  }
}
