import { tokenize } from './lexer.ts';
import { parse, splitArms } from './parser.ts';
import type { Node } from './parser.ts';
import { UsagiError } from './error.ts';
import type { Word, Words } from './words.ts';

const UNIT = '  ';

type Step = { indent: number; level: number };
type Context = { level: number; opener: number; closes: (word: Word) => boolean; base: number; steps: Step[] };
type Row = { texts: string[]; comment: string; level: number; inner: number };

const isKeyword = (word: Word, keyword: string) => word.kind === 'keyword' && word.keyword === keyword;
const isBlockEnd = (word: Word) => isKeyword(word, 'blockEnd');

export function format(source: string, words: Words, file?: string): string {
  const before = shape(source, words, file);
  const bom = source.startsWith('﻿') ? '﻿' : '';
  const text = source.slice(bom.length);
  const eol = text.slice(0, text.indexOf('\n') + 1).endsWith('\r\n') ? '\r\n' : '\n';
  const contexts: Context[] = [{ level: 0, opener: 0, closes: () => false, base: 0, steps: [] }];
  const rows: Row[] = [];
  let starting = false;
  for (const line of text.split(/\r?\n/)) {
    const hash = line.indexOf('#');
    const code = hash < 0 ? line : line.slice(0, hash);
    const comment = hash < 0 ? '' : line.slice(hash).trimEnd();
    const texts: string[] = code.match(/\S+/g) ?? [];
    if (!texts.length) {
      rows.push({ texts, comment, level: 0, inner: -1 });
      continue;
    }
    const context = contexts[contexts.length - 1];
    const closing = context.closes(words.classify(texts[0]));
    const level = closing ? context.opener : place(context, code.search(/\S/) + 1);
    rows.push({ texts, comment, level, inner: closing ? context.level : level });
    for (const token of texts) {
      const word = words.classify(token);
      const top = contexts[contexts.length - 1];
      if (top.closes(word)) contexts.pop();
      else if (isKeyword(word, 'blockStart')) contexts.push({ level: level + 1, opener: level, closes: isBlockEnd, base: 0, steps: [] });
      else if (starting && word.kind === 'funcDecl') {
        const index = word.index;
        contexts.push({ level, opener: level, closes: (next) => next.kind === 'funcEnd' && next.index === index, base: 0, steps: [] });
      }
      starting = isKeyword(word, 'functionStart');
    }
  }
  let below = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].inner >= 0) below = rows[i].inner;
    else rows[i].level = below;
  }
  const lines: string[] = [];
  for (const { texts, comment, level } of rows) {
    const content = (comment ? [...texts, comment] : texts).join(' ');
    if (content) lines.push(UNIT.repeat(level) + content);
    else if (lines.length && lines[lines.length - 1] !== '') lines.push('');
  }
  while (lines[lines.length - 1] === '') lines.pop();
  const result = bom + lines.map((line) => line + eol).join('');
  if (shape(result, words, file) !== before) throw new UsagiError('정리한 코드의 뜻이 원래와 달라져서 그대로 뒀대! 우사기랭 버그니까 이슈로 알려 주면 돼');
  return result;
}

function place(context: Context, indent: number): number {
  if (!context.base || indent <= context.base) {
    context.base ||= indent;
    context.steps = [{ indent: context.base, level: context.level }];
    return context.level;
  }
  const { steps } = context;
  while (steps[steps.length - 1].indent > indent) steps.pop();
  const last = steps[steps.length - 1];
  if (last.indent === indent) return last.level;
  steps.push({ indent, level: last.level + 1 });
  return last.level + 1;
}

function shape(source: string, words: Words, file?: string): string {
  const nodes = parse(source, words, file);
  const tokens = tokenize(source, words, file);
  const arms: string[] = [];
  const walk = (list: Node[]): void => {
    for (const node of list) {
      if (node.kind === 'token') continue;
      if (node.kind === 'block') arms.push(splitArms(node)?.map((arm) => arm.length).join(',') ?? '');
      walk(node.body);
    }
  };
  walk(nodes);
  return JSON.stringify([tokens.map((token) => token.text), tokens.map((token) => token.col === token.indent), arms]);
}
