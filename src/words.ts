import type { Language } from './language.ts';

export type Keyword =
  | 'print' | 'charPrint' | 'textPrint' | 'linePrint' | 'show' | 'peek'
  | 'input' | 'readLine' | 'readLines' | 'arguments' | 'import' | 'parse'
  | 'equal' | 'less' | 'greater' | 'match' | 'wildcard' | 'guard' | 'or'
  | 'isInteger' | 'isList' | 'isAtom' | 'isFunction' | 'isDict'
  | 'add' | 'subtract' | 'multiply' | 'divide' | 'remainder'
  | 'return' | 'crash' | 'check' | 'blockStart' | 'blockEnd' | 'functionStart' | 'assignment'
  | 'empty' | 'cons' | 'head' | 'tail' | 'range'
  | 'length' | 'reverse' | 'append' | 'take' | 'drop' | 'zip' | 'split' | 'join'
  | 'dict' | 'put' | 'get' | 'remove' | 'entries' | 'fromEntries'
  | 'map' | 'filter' | 'fold' | 'flatMap' | 'any' | 'all' | 'find' | 'sort'
  | 'partial' | 'compose' | 'pipe' | 'flip' | 'reference';

export type Word =
  | { kind: 'keyword'; keyword: Keyword }
  | { kind: 'number'; value: bigint }
  | { kind: 'atom'; index: number }
  | { kind: 'tag'; index: number }
  | { kind: 'variable'; slot: number }
  | { kind: 'varCall'; slot: number }
  | { kind: 'funcDecl'; index: number }
  | { kind: 'funcEnd'; index: number }
  | { kind: 'funcCall'; index: number }
  | { kind: 'funcRef'; index: number }
  | { kind: 'unknown' };

const KEYWORDS: [keyof Language, Keyword][] = [
  ['Print', 'print'],
  ['CharPrint', 'charPrint'],
  ['TextPrint', 'textPrint'],
  ['LinePrint', 'linePrint'],
  ['Show', 'show'],
  ['Peek', 'peek'],
  ['Input', 'input'],
  ['ReadLine', 'readLine'],
  ['ReadLines', 'readLines'],
  ['Arguments', 'arguments'],
  ['Import', 'import'],
  ['Parse', 'parse'],
  ['Equal', 'equal'],
  ['Less', 'less'],
  ['Greater', 'greater'],
  ['Match', 'match'],
  ['Wildcard', 'wildcard'],
  ['Guard', 'guard'],
  ['Or', 'or'],
  ['IsInteger', 'isInteger'],
  ['IsList', 'isList'],
  ['IsAtom', 'isAtom'],
  ['IsFunction', 'isFunction'],
  ['IsDict', 'isDict'],
  ['Add', 'add'],
  ['Subtract', 'subtract'],
  ['Multiply', 'multiply'],
  ['Divide', 'divide'],
  ['Remainder', 'remainder'],
  ['Return', 'return'],
  ['Crash', 'crash'],
  ['Check', 'check'],
  ['BlockStart', 'blockStart'],
  ['BlockEnd', 'blockEnd'],
  ['FunctionStart', 'functionStart'],
  ['Assignment', 'assignment'],
  ['Empty', 'empty'],
  ['Cons', 'cons'],
  ['Head', 'head'],
  ['Tail', 'tail'],
  ['Range', 'range'],
  ['Length', 'length'],
  ['Reverse', 'reverse'],
  ['Append', 'append'],
  ['Take', 'take'],
  ['Drop', 'drop'],
  ['Zip', 'zip'],
  ['Split', 'split'],
  ['Join', 'join'],
  ['Dict', 'dict'],
  ['Put', 'put'],
  ['Get', 'get'],
  ['Remove', 'remove'],
  ['Entries', 'entries'],
  ['FromEntries', 'fromEntries'],
  ['Map', 'map'],
  ['Filter', 'filter'],
  ['Fold', 'fold'],
  ['FlatMap', 'flatMap'],
  ['Any', 'any'],
  ['All', 'all'],
  ['Find', 'find'],
  ['Sort', 'sort'],
  ['Partial', 'partial'],
  ['Compose', 'compose'],
  ['Pipe', 'pipe'],
  ['Flip', 'flip'],
  ['Reference', 'reference'],
];

const VARIABLE_LETTERS = new Set(['우', '라', '아']);

function variableSlot(text: string): number {
  const chars = [...text];
  return chars[0] === '우' && chars.every((c) => VARIABLE_LETTERS.has(c)) ? chars.length : 0;
}

export class Words {
  lang: Language;
  private keywords: Map<string, Keyword>;

  constructor(lang: Language) {
    this.lang = lang;
    this.keywords = new Map(KEYWORDS.map(([field, keyword]) => [lang[field], keyword]));
  }

  atomName(index: number): string {
    return '우' + '라'.repeat(index - 1) + this.lang.AtomSuffix;
  }

  functionName(index: number, suffix = ''): string {
    return this.lang.FunctionPrefix + this.lang.FunctionUnit.repeat(index) + suffix;
  }

  classify(text: string): Word {
    const keyword = this.keywords.get(text);
    if (keyword) return { kind: 'keyword', keyword };
    const fn = this.functionWord(text);
    if (fn) return fn;
    const value = this.number(text);
    if (value !== null) return { kind: 'number', value };
    const slot = variableSlot(text);
    if (slot) return { kind: 'variable', slot };
    const atom = this.lang.AtomSuffix;
    if (text.endsWith(atom)) {
      const index = variableSlot(text.slice(0, -atom.length));
      if (index) return { kind: 'atom', index };
    }
    const call = this.lang.FunctionCallSuffix;
    if (text.endsWith(call)) {
      const callee = text.slice(0, -call.length);
      const target = variableSlot(callee);
      if (target) return { kind: 'varCall', slot: target };
      const tag = callee.endsWith(atom) ? variableSlot(callee.slice(0, -atom.length)) : 0;
      if (tag) return { kind: 'tag', index: tag };
    }
    return { kind: 'unknown' };
  }

  private functionWord(text: string): Word | null {
    const { FunctionPrefix: prefix, FunctionUnit: unit } = this.lang;
    if (!text.startsWith(prefix)) return null;
    let rest = text.slice(prefix.length);
    let index = 0;
    while (unit && rest.startsWith(unit)) {
      rest = rest.slice(unit.length);
      index++;
    }
    if (index === 0) return null;
    if (rest === this.lang.FunctionDeclSuffix) return { kind: 'funcDecl', index };
    if (rest === this.lang.FunctionEndSuffix) return { kind: 'funcEnd', index };
    if (rest === this.lang.FunctionCallSuffix) return { kind: 'funcCall', index };
    if (rest === '') return { kind: 'funcRef', index };
    return null;
  }

  private number(text: string): bigint | null {
    const { Negative: minus, Number: base } = this.lang;
    let rest = text;
    let negative = false;
    while (minus && rest.startsWith(minus)) {
      rest = rest.slice(minus.length);
      negative = !negative;
    }
    if (!rest.startsWith(base) || !/^!*$/.test(rest.slice(base.length))) return null;
    const value = BigInt(rest.length - base.length);
    return negative ? -value : value;
  }
}
