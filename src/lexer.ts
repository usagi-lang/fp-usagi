import type { Word, Words } from './words.ts';
import type { Cache } from './interpreter.ts';

export type Token = { kind: 'token'; text: string; word: Word; line: number; col: number; indent: number; file?: string } & Cache;

const CACHE: Cache = { size: undefined, reach: undefined, span: undefined, arity: undefined, plan: undefined, parts: undefined, pattern: undefined };

export function tokenize(source: string, words: Words, file?: string): Token[] {
  const tokens: Token[] = [];
  source.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.split('#')[0];
    const indent = line.search(/\S/) + 1;
    for (const m of line.matchAll(/\S+/g)) {
      tokens.push({ kind: 'token', text: m[0], word: words.classify(m[0]), line: i + 1, col: m.index! + 1, indent, file, ...CACHE });
    }
  });
  return tokens;
}
