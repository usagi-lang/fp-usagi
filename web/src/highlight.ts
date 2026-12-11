import { LANGUAGE } from '../../src/language.ts';
import { Words } from '../../src/words.ts';
import type { Keyword } from '../../src/words.ts';
import type { Pos } from '../../src/error.ts';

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
  isInteger: 'cmp',
  isList: 'cmp',
  isAtom: 'cmp',
  isFunction: 'cmp',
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

export type Mark = Pos & { kind: 'error' | 'warn' };

export function highlight(source: string, mark: Mark | null = null): string {
  const lines = source.split('\n').map((line, index) => {
    const hash = line.indexOf('#');
    const code = hash < 0 ? line : line.slice(0, hash);
    const comment = hash < 0 ? '' : `<span class="t-comment">${escape(line.slice(hash))}</span>`;
    const marked = mark?.line === index + 1 ? mark.col - 1 : -1;
    return code.replace(/\S+/g, (token, at: number) => {
      const extra = at === marked ? ` t-${mark!.kind}` : '';
      return `<span class="t-${tokenClass(token)}${extra}">${escape(token)}</span>`;
    }) + comment;
  });
  return lines.join('\n') + '\n';
}
