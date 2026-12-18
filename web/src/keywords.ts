import { LANGUAGE } from '../../src/language.ts';
import { tokenize } from '../../src/lexer.ts';
import { Words } from '../../src/words.ts';
import type { Word } from '../../src/words.ts';
import { DICTIONARY } from './dictionary.ts';
import type { Entry } from './dictionary.ts';

const words = new Words(LANGUAGE);

const SAME: Record<string, string> = { funcDecl: 'functionStart', funcEnd: 'functionStart', blockEnd: 'blockStart' };

const GROUPS: Record<string, string> = {
  add: 'arithmetic',
  subtract: 'arithmetic',
  multiply: 'arithmetic',
  divide: 'arithmetic',
  remainder: 'arithmetic',
  equal: 'comparison',
  less: 'comparison',
  greater: 'comparison',
  functionStart: 'function',
  return: 'function',
  funcCall: 'function',
  funcRef: 'functionValue',
  varCall: 'functionValue',
  dict: 'dict',
  put: 'dict',
  get: 'dict',
  remove: 'dict',
  entries: 'dict',
  fromEntries: 'dict',
};

export function kindOf(word: Word): string | null {
  switch (word.kind) {
    case 'keyword':
      return SAME[word.keyword] ?? word.keyword;
    case 'number':
    case 'variable':
    case 'unknown':
      return null;
    default:
      return SAME[word.kind] ?? word.kind;
  }
}

export function kinds(code: string): string[] {
  const found = new Set<string>();
  for (const token of tokenize(code, words)) {
    const kind = kindOf(token.word);
    if (kind) found.add(kind);
  }
  return [...found];
}

export const concept = (kind: string): string => GROUPS[kind] ?? kind;

const ENTRIES = new Map<string, Entry>();
for (const entry of DICTIONARY) {
  const kind = kindOf(words.classify(entry.word.split(' ')[0]));
  if (kind && !ENTRIES.has(kind)) ENTRIES.set(kind, entry);
}

export const keywordEntry = (kind: string): Entry | undefined => ENTRIES.get(kind);
