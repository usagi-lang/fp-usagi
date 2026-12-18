import { LANGUAGE } from '../../src/language.ts';
import { Words } from '../../src/words.ts';
import type { Keyword } from '../../src/words.ts';
import type { Pos } from '../../src/error.ts';
import { meaning } from './meaning.ts';

const words = new Words(LANGUAGE);

const KEYWORD_CLASS: Record<Keyword, string> = {
  print: 'io',
  charPrint: 'io',
  textPrint: 'io',
  linePrint: 'io',
  show: 'io',
  peek: 'io',
  input: 'io',
  readLine: 'io',
  readLines: 'io',
  arguments: 'io',
  import: 'io',
  parse: 'io',
  assignment: 'bind',
  add: 'op',
  subtract: 'op',
  multiply: 'op',
  divide: 'op',
  remainder: 'op',
  equal: 'cmp',
  less: 'cmp',
  greater: 'cmp',
  match: 'cmp',
  wildcard: 'var',
  guard: 'cmp',
  or: 'cmp',
  isInteger: 'cmp',
  isList: 'cmp',
  isAtom: 'cmp',
  isFunction: 'cmp',
  isDict: 'cmp',
  return: 'ret',
  crash: 'ret',
  check: 'cmp',
  blockStart: 'block',
  blockEnd: 'block',
  functionStart: 'decl',
  empty: 'list',
  cons: 'list',
  head: 'list',
  tail: 'list',
  range: 'list',
  length: 'list',
  reverse: 'list',
  append: 'list',
  take: 'list',
  drop: 'list',
  zip: 'list',
  split: 'list',
  join: 'list',
  dict: 'list',
  put: 'list',
  get: 'list',
  remove: 'list',
  entries: 'list',
  fromEntries: 'list',
  map: 'list',
  filter: 'list',
  fold: 'list',
  flatMap: 'list',
  any: 'list',
  all: 'list',
  find: 'list',
  sort: 'list',
  partial: 'fn',
  compose: 'fn',
  pipe: 'fn',
  flip: 'fn',
  reference: 'fn',
};

export function tokenClass(text: string): string {
  const word = words.classify(text);
  switch (word.kind) {
    case 'keyword':
      return KEYWORD_CLASS[word.keyword];
    case 'number':
    case 'atom':
    case 'tag':
      return 'num';
    case 'variable':
    case 'varCall':
      return 'var';
    case 'funcDecl':
    case 'funcEnd':
      return 'decl';
    case 'funcCall':
    case 'funcRef':
      return 'fn';
    case 'unknown':
      return 'bad';
  }
}

export const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const inline = (text: string) =>
  escape(text)
    .replace(/`([^`]+)`/g, (_, code: string) => `<code>${code}</code>`)
    .replace(/\*\*([^*]+)\*\*/g, (_, bold: string) => `<strong>${bold}</strong>`);

export const paintWords = (text: string) =>
  text.replace(/\S+/g, (word) => {
    const kind = tokenClass(word);
    return kind === 'bad' ? escape(word) : `<span class="t-${kind}" title="${escape(meaning(word)).replace(/"/g, '&quot;')}">${escape(word)}</span>`;
  });

export const prose = (text: string) =>
  text
    .split(/`([^`]+)`/)
    .map((part, i) => (i % 2 ? `<code>${paintWords(part)}</code>` : inline(part)))
    .join('');

export type Mark = Pos & { kind: 'error' | 'warn' | 'check-error' | 'check-warn' | 'step' };

export function paintLine(line: string, marks: Mark[] = []): string {
  const hash = line.indexOf('#');
  const code = hash < 0 ? line : line.slice(0, hash);
  const comment = hash < 0 ? '' : `<span class="t-comment">${escape(line.slice(hash))}</span>`;
  return (
    code.replace(/\S+/g, (token, at: number) => {
      let extra = '';
      for (const mark of marks) if (mark.col - 1 === at && !extra.includes(` t-${mark.kind}`)) extra += ` t-${mark.kind}`;
      return `<span class="t-${tokenClass(token)}${extra}">${escape(token)}</span>`;
    }) + comment
  );
}

export function paintLines(source: string, marks: Mark[] = []): string[] {
  const byLine = new Map<number, Mark[]>();
  for (const mark of marks) {
    const list = byLine.get(mark.line);
    if (list) list.push(mark);
    else byLine.set(mark.line, [mark]);
  }
  return source.split('\n').map((line, index) => paintLine(line, byLine.get(index + 1)));
}

export function highlight(source: string, marks: Mark[] = []): string {
  return paintLines(source, marks).join('\n') + '\n';
}
