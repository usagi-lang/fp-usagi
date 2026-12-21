import { LANGUAGE } from './language.ts';
import { Words } from './words.ts';
import { Session, arityOf, display, isFunc, run } from './interpreter.ts';
import type { Atom, Func, HostModule, IO, List, Value } from './interpreter.ts';
import { check as inspect } from './check.ts';
import type { CheckOptions, Problem } from './check.ts';
import { keyable, pairs, put } from './dict.ts';
import type { Dict, Tree } from './dict.ts';
import { UsagiError, explain } from './error.ts';
import type { Pos, Step } from './error.ts';

export { Session, UsagiError, explain, run };
export type { Atom, CheckOptions, Dict, Func, HostModule, IO, List, Pos, Problem, Step, Value };

export type Data = Value | number | boolean | string | Data[] | Map<Data, Data>;
export type Plain = bigint | Atom | Func | Plain[] | Map<Plain, Plain>;

const words = new Words(LANGUAGE);
const EMPTY: List = { kind: 'empty' };
const KINDS = new Set(['cons', 'empty', 'atom', 'dict', 'closure', 'composed', 'builtin', 'flipped']);

const isValue = (data: object): data is Exclude<Value, bigint> => !Array.isArray(data) && !(data instanceof Map) && KINDS.has((data as { kind?: string }).kind ?? '');

function list(items: Value[]): List {
  let result = EMPTY;
  for (let k = items.length - 1; k >= 0; k--) result = { kind: 'cons', head: items[k], tail: result };
  return result;
}

export function check(source: string, options: CheckOptions = {}): Problem[] {
  return inspect(source, words, options);
}

export function atom(count: number): Atom {
  if (!Number.isSafeInteger(count) || count < 1) throw new TypeError(`아톰의 글자 수는 1 이상의 정수여야 합니다: ${count}`);
  return { kind: 'atom', index: count };
}

export function isFunction(value: Value): value is Func {
  return isFunc(value);
}

export function arity(fn: Func): number {
  return arityOf(fn);
}

export function show(value: Value): string {
  return display(value, words);
}

export function toValue(data: Data): Value {
  if (typeof data === 'bigint') return data;
  if (typeof data === 'boolean') return data ? 1n : 0n;
  if (typeof data === 'number') {
    if (!Number.isSafeInteger(data)) throw new TypeError(`우사기랭 값으로 바꿀 수 있는 수는 정수뿐입니다: ${data}`);
    return BigInt(data);
  }
  if (typeof data === 'string') return list([...data].map((char) => BigInt(char.codePointAt(0)!)));
  if (Array.isArray(data)) return list(data.map(toValue));
  if (data instanceof Map) {
    let root: Tree = null;
    for (const [key, item] of data) {
      const converted = toValue(key);
      if (!keyable(converted)) throw new TypeError('함수가 들어 있는 값은 딕셔너리 키가 될 수 없습니다.');
      root = put(root, converted, toValue(item));
    }
    return { kind: 'dict', root };
  }
  if (data !== null && typeof data === 'object' && isValue(data)) return data;
  throw new TypeError(`우사기랭 값으로 바꿀 수 없습니다: ${String(data)}. 일반 객체는 Map으로 넘기세요.`);
}

export function fromValue(value: Value): Plain {
  if (typeof value === 'bigint' || value.kind === 'atom' || isFunc(value)) return value;
  if (value.kind === 'dict') return new Map(pairs(value.root).map(([key, item]) => [fromValue(key), fromValue(item)]));
  const items: Plain[] = [];
  for (let rest: List = value; rest.kind === 'cons'; rest = rest.tail) items.push(fromValue(rest.head));
  return items;
}

export function textOf(value: Value): string | null {
  if (typeof value === 'bigint' || (value.kind !== 'cons' && value.kind !== 'empty')) return null;
  let text = '';
  for (let rest: List = value; rest.kind === 'cons'; rest = rest.tail) {
    const code = rest.head;
    if (typeof code !== 'bigint' || code < 0n || code > 0x10ffffn) return null;
    text += String.fromCodePoint(Number(code));
  }
  return text;
}
