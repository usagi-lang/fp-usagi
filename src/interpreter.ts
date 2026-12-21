import { LANGUAGE } from './language.ts';
import type { Language } from './language.ts';
import { Words } from './words.ts';
import type { Keyword } from './words.ts';
import { parse, splitArms } from './parser.ts';
import type { Block, Lambda, Node } from './parser.ts';
import type { Token } from './lexer.ts';
import { UsagiError, noted, warning } from './error.ts';
import type { Peek, Warning } from './error.ts';
import { count, get, keyable, pairs, put, remove } from './dict.ts';
import type { Dict, Tree } from './dict.ts';
import { STANDARD } from './std.ts';

export type Note =
  | { kind: 'print'; keyword: Keyword; value: Value }
  | { kind: 'bind'; before: Env; after: Env }
  | { kind: 'test'; holds: boolean }
  | { kind: 'check' };

export type Tracer = {
  statement(at: Token, env: Env): void;
  arm(at: Node, env: Env, outer: Env, index: number): void;
  effect(at: Token, note: Note): void;
  enter(fn: Func | string, args: Value[] | null, at: Token | undefined): void;
  tail(fn: Func, args: Value[]): void;
  leave(value: Value): void;
  finish(env: Env): void;
};

export type HostModule = { name: string; file: string; source: string };

export type IO = {
  write(text: string): void;
  read(): number;
  args?: string[];
  load?(file: string): string | null;
  missing?: string;
  hosts?: HostModule[];
  warn?(warning: Warning): void;
  peek?(peek: Peek): void;
};

export type Env = { slot: number; value: Value; next: Env } | null;
type Scope = { table: Map<number, Closure>; parent: Scope | null };
export type Closure = { kind: 'closure'; name: string; params: number[]; body: Node[]; env: Env; scope: Scope };
export type Composed = { kind: 'composed'; name: string; first: Func; then: Func };
export type Builtin = { kind: 'builtin'; name: string; ops: Keyword[]; arity: number; bound: Value[]; at: Token; tag?: Atom };
export type Flipped = { kind: 'flipped'; name: string; fn: Func; bound: Value[] };
export type Func = Closure | Composed | Builtin | Flipped;
export type List = { kind: 'cons'; head: Value; tail: List } | { kind: 'empty' };
export type Atom = { kind: 'atom'; index: number };
export type Value = bigint | Func | List | Atom | Dict;

type Outcome =
  | { kind: 'done'; env: Env }
  | { kind: 'return'; value: Value }
  | { kind: 'tail'; fn: Func; args: Value[]; at: Token };

type After = { cur: Cursor; env: Env; skip: boolean };
type Resume = { kind: 'resume'; cur: Cursor; env: Env; scope: Scope; value: boolean; after: After[] | null };
type Branches = { arms: Node[][]; quick: boolean };
type Settled = Outcome | Resume | { kind: 'more'; env: Env; scope: Scope; first: Task<Outcome> | null };
export type Cursor = { nodes: Node[]; i: number };
export type Shape =
  | { kind: 'any' }
  | { kind: 'bind'; slot: number }
  | { kind: 'value'; value: Value }
  | { kind: 'cons'; head: Shape; tail: Shape }
  | { kind: 'as'; slot: number; shape: Shape }
  | { kind: 'or'; left: Shape; right: Shape };
type Arm = { cur: Cursor; env: Env };
type Result = Value | Value[] | Outcome | Arm | boolean | null;
type Task<T> = Generator<unknown, T, Result>;

const EMPTY: List = { kind: 'empty' };
const NOTHING: Dict = { kind: 'dict', root: null };
export const CALLERS = new Set<Keyword>(['map', 'filter', 'fold', 'flatMap', 'any', 'all', 'find', 'sort', 'pipe', 'import']);
export const DEPTH = 500_000;
export const COMPARISONS = new Set<Keyword>(['equal', 'less', 'greater']);
export const PRINTS = new Set<Keyword>(['print', 'charPrint', 'textPrint', 'linePrint']);
export const OPERATORS = new Map<Keyword, number>([
  ['input', 0],
  ['readLine', 0],
  ['readLines', 0],
  ['arguments', 0],
  ['import', 1],
  ['show', 1],
  ['peek', 1],
  ['parse', 1],
  ['crash', 1],
  ['empty', 0],
  ['add', 2],
  ['subtract', 2],
  ['multiply', 2],
  ['divide', 2],
  ['remainder', 2],
  ['cons', 2],
  ['head', 1],
  ['tail', 1],
  ['range', 2],
  ['length', 1],
  ['reverse', 1],
  ['append', 2],
  ['take', 2],
  ['drop', 2],
  ['zip', 2],
  ['split', 2],
  ['join', 2],
  ['map', 2],
  ['filter', 2],
  ['fold', 3],
  ['flatMap', 2],
  ['any', 2],
  ['all', 2],
  ['find', 2],
  ['sort', 2],
  ['partial', 2],
  ['compose', 2],
  ['pipe', 2],
  ['flip', 1],
  ['isInteger', 1],
  ['isList', 1],
  ['isAtom', 1],
  ['isFunction', 1],
  ['isDict', 1],
  ['dict', 0],
  ['put', 3],
  ['get', 2],
  ['remove', 2],
  ['entries', 1],
  ['fromEntries', 1],
]);
export const VALUES = new Set<Keyword>([
  'add', 'subtract', 'multiply', 'divide', 'remainder',
  'cons', 'head', 'tail', 'range', 'length', 'reverse', 'append', 'take', 'drop', 'zip', 'split', 'join',
  'partial', 'compose', 'flip', 'isInteger', 'isList', 'isAtom', 'isFunction', 'isDict', 'show', 'parse', 'arguments',
  'put', 'get', 'remove', 'entries', 'fromEntries',
]);

export function arityOf(fn: Func): number {
  if (fn.kind === 'composed') return arityOf(fn.first);
  if (fn.kind === 'flipped') return arityOf(fn.fn) - fn.bound.length;
  return fn.kind === 'closure' ? fn.params.length : fn.arity;
}

export function isFunc(value: Value): value is Func {
  return typeof value === 'object' && (value.kind === 'closure' || value.kind === 'composed' || value.kind === 'builtin' || value.kind === 'flipped');
}

export function display(value: Value, words: Words): string {
  if (typeof value === 'bigint') return value.toString();
  if (isFunc(value)) return value.name;
  if (value.kind === 'atom') return words.atomName(value.index);
  if (value.kind === 'dict') return `{${pairs(value.root).map(([key, item]) => `${display(key, words)}: ${display(item, words)}`).join(', ')}}`;
  const parts: string[] = [];
  for (let list: List = value; list.kind === 'cons'; list = list.tail) parts.push(display(list.head, words));
  return `[${parts.join(', ')}]`;
}

export function missingHost(number: bigint, hosts: number): string {
  if (!hosts) return `${number}번 호스트 모듈은 여기 없대! 호스트 모듈은 그 모듈을 넣어 주는 실행 환경에서만 쓸 수 있어`;
  return `${number}번 호스트 모듈은 없대! 이 실행 환경에는 ${hosts === 1 ? '-1번만' : `-1번부터 -${hosts}번까지`} 있어`;
}

export function hostAt(number: bigint, hosts: HostModule[]): HostModule | undefined {
  return number < 0n && -number <= BigInt(hosts.length) ? hosts[Number(-number) - 1] : undefined;
}

const overflowed = (err: unknown) =>
  (err instanceof RangeError && err.message.includes('call stack')) || (err instanceof Error && err.name === 'InternalError');

export function run(source: string, io: IO): Value {
  return new Session(io).run(source);
}

export class Session {
  private io: IO;
  private words = new Words(LANGUAGE);
  private env: Env = null;
  private scope: Scope | null = null;
  private warned = new Set<Token>();
  private modules = new Map<string, Value>();
  private loading: { key: string; label: string }[] = [];
  private busy = false;
  private depth = 0;
  private frames = new Array<Token | undefined>(64).fill(undefined);
  private branches = new WeakMap<Block, Branches | null>();
  private tracer: Tracer | undefined;

  constructor(io: IO, tracer?: Tracer) {
    this.io = io;
    this.tracer = tracer;
  }

  run(source: string, file?: string): Value {
    return this.guard(() => {
      const nodes = parse(source, this.words, file);
      const scope = this.hoist(nodes, this.env, this.scope);
      this.scope = scope;
      const outcome = this.drive(this.sequence({ nodes, i: 0 }, this.env, scope));
      let value: Value = 0n;
      if (outcome.kind === 'done') this.env = outcome.env;
      if (outcome.kind === 'return') value = outcome.value;
      if (outcome.kind === 'tail') value = this.drive(this.call(outcome.fn, outcome.args, outcome.at));
      if (this.tracer) this.tracer.finish(this.env);
      return value;
    });
  }

  invoke(fn: Value, args: Value[]): Value {
    return this.guard(() => {
      if (!isFunc(fn)) throw new UsagiError(`호스트가 부른 자리에는 함수가 와야 하는데 ${this.kind(fn)} 왔네!`);
      const arity = arityOf(fn);
      if (args.length !== arity) throw new UsagiError(`'${fn.name}' 함수는 매개변수가 ${arity}개인데 인자가 ${args.length}개 왔어!`);
      return this.drive(this.call(fn, args));
    });
  }

  show(value: Value): string {
    return display(value, this.words);
  }

  private guard<T>(work: () => T): T {
    if (this.busy) throw new Error('우사기랭 세션이 실행 중일 때는 run이나 invoke를 다시 부를 수 없습니다.');
    this.busy = true;
    this.depth = 0;
    try {
      return work();
    } catch (err) {
      if (overflowed(err)) throw new UsagiError('너무 깊이 들어갔어~ 값이나 식이 너무 깊이 겹쳐 있대!');
      if (err instanceof UsagiError) this.trace(err);
      throw err;
    } finally {
      this.busy = false;
    }
  }

  private trace(err: UsagiError): void {
    for (let k = this.depth - 1; k >= 0; k--) {
      const at = this.frames[k];
      if (!at) continue;
      const imported = at.word.kind === 'keyword' && at.word.keyword === 'import';
      err.through(imported ? 'import' : 'call', at, at.text);
    }
  }

  private drive<T>(task: Task<T>): T {
    const stack: Task<Result>[] = [task as Task<Result>];
    let value: Result | undefined;
    let failure: unknown;
    let failed = false;
    while (stack.length) {
      const top = stack[stack.length - 1];
      let step: IteratorResult<unknown, Result>;
      try {
        step = failed ? top.throw(failure) : top.next(value as Result);
      } catch (err) {
        stack.pop();
        failure = err;
        failed = true;
        continue;
      }
      failed = false;
      if (step.done) {
        stack.pop();
        value = step.value;
      } else {
        stack.push(step.value as Task<Result>);
        value = undefined;
      }
    }
    if (failed) throw failure;
    return value as T;
  }

  private hoist(nodes: Node[], env: Env, parent: Scope | null): Scope {
    let scope: Scope | null = null;
    for (const node of nodes) {
      if (node.kind !== 'func') continue;
      scope ??= { table: new Map(), parent };
      if (scope.table.has(node.index)) throw new UsagiError(`'${node.name}' 함수가 같은 블록에 두 번 있네! 하나는 이름을 바꾸면 돼`, node);
      scope.table.set(node.index, { kind: 'closure', name: node.name, params: node.params, body: node.body, env, scope });
    }
    return scope ?? parent ?? { table: new Map(), parent };
  }

  private block(body: Node[], env: Env, scope: Scope): Task<Outcome> {
    return this.sequence({ nodes: body, i: 0 }, env, this.hoist(body, env, scope));
  }

  private *sequence(cur: Cursor, env: Env, scope: Scope, first: Task<Outcome> | null = null): Task<Outcome> {
    for (;;) {
      if (first) {
        const outcome = (yield first) as Outcome;
        if (outcome.kind !== 'done') return outcome;
      }
      const settled = this.settle(cur, env, scope);
      if (settled.kind === 'resume') return (yield this.resume(settled)) as Outcome;
      if (settled.kind !== 'more') return settled;
      env = settled.env;
      first = settled.first;
      if (first) continue;
      const node = cur.nodes[cur.i++];
      if (node.kind === 'func') {
        scope.table.get(node.index)!.env = env;
        continue;
      }
      if (node.kind === 'block') {
        const outcome = (yield this.block(node.body, env, scope)) as Outcome;
        if (outcome.kind !== 'done') return outcome;
        continue;
      }
      if (node.kind === 'lambda') throw new UsagiError('익명 함수만 덩그러니 있네... 변수에 바인딩하거나 인자로 넘기면 돼', node);
      if (this.tracer) this.tracer.statement(node, env);
      const word = node.word;
      if (word.kind === 'funcCall' || word.kind === 'varCall' || word.kind === 'tag') {
        this.unused(node);
        cur.i--;
        if (this.value(cur, env, scope, true) === undefined) yield this.expr(cur, env, scope);
        continue;
      }
      if (word.kind !== 'keyword') throw this.misplaced(node);
      const keyword = word.keyword;
      if (PRINTS.has(keyword)) {
        this.print(keyword, this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value), node);
      } else if (keyword === 'check') {
        const actual = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
        this.check(node, actual, this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value));
      } else if (keyword === 'assignment') {
        const shape = pattern(cur, node, [], this.words.lang, '코드가');
        env = this.destructure(node, shape, this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value), env);
      } else if (keyword === 'match') {
        cur.i--;
        if (this.value(cur, env, scope, true) === undefined) yield this.expr(cur, env, scope);
      } else if (COMPARISONS.has(keyword)) {
        const outcome = (yield this.condition(node, cur, env, scope)) as Outcome | null;
        if (outcome) return outcome;
      } else if (this.isStatementOperator(keyword)) {
        this.unused(node);
        cur.i--;
        if (this.value(cur, env, scope, true) === undefined) yield this.expr(cur, env, scope);
      } else {
        throw this.misplaced(node);
      }
    }
  }

  private settle(cur: Cursor, env: Env, scope: Scope): Settled {
    while (cur.i < cur.nodes.length) {
      const node = cur.nodes[cur.i];
      if (node.kind === 'func') {
        scope.table.get(node.index)!.env = env;
        cur.i++;
        continue;
      }
      if (node.kind !== 'token' || node.word.kind !== 'keyword') break;
      const keyword = node.word.keyword;
      const start = cur.i++;
      if (keyword === 'return') {
        if (this.tracer) this.tracer.statement(node, env);
        if (!this.returns(node, cur)) return { kind: 'return', value: 0n };
        return this.quickTail(cur, env, scope);
      }
      if (PRINTS.has(keyword) && this.plain(cur.nodes, cur.i) >= 0) {
        if (this.tracer) this.tracer.statement(node, env);
        this.print(keyword, this.value(cur, env, scope, true)!, node);
        continue;
      }
      if (keyword === 'assignment') {
        const shape = pattern(cur, node, [], this.words.lang, '코드가');
        if (this.plain(cur.nodes, cur.i) >= 0) {
          if (this.tracer) this.tracer.statement(node, env);
          env = this.destructure(node, shape, this.value(cur, env, scope, true)!, env);
          continue;
        }
      }
      if (COMPARISONS.has(keyword) && this.operands(cur.nodes, this.chain(cur.nodes, cur.i), 2) >= 0) {
        if (this.tracer) this.tracer.statement(node, env);
        const holds = this.decide(node, cur, env, scope, true);
        if (this.tracer) this.tracer.effect(node, { kind: 'test', holds });
        const next = cur.nodes[cur.i];
        if (!next) throw new UsagiError('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', node);
        if (next.kind !== 'block') {
          if (!holds) this.skip(cur, env, scope);
          continue;
        }
        cur.i++;
        if (!holds) continue;
        const inner = { nodes: next.body, i: 0 };
        const settled = this.settle(inner, env, this.hoist(next.body, env, scope));
        if (settled.kind === 'done') continue;
        if (settled.kind === 'more') return { kind: 'more', env, scope, first: this.sequence(inner, settled.env, settled.scope, settled.first) };
        if (settled.kind === 'resume') return { kind: 'more', env, scope, first: this.resume(settled) };
        return settled;
      }
      cur.i = start;
      break;
    }
    return cur.i < cur.nodes.length ? { kind: 'more', env, scope, first: null } : { kind: 'done', env };
  }

  private print(keyword: Keyword, value: Value, at: Token): void {
    if (keyword === 'print') this.io.write(this.show(value) + '\n');
    else if (keyword === 'charPrint') this.io.write(this.char(value, at));
    else if (keyword === 'textPrint') this.io.write(this.text(value, at));
    else this.io.write(this.text(value, at) + '\n');
    if (this.tracer) this.tracer.effect(at, { kind: 'print', keyword, value });
  }

  private *condition(first: Token, cur: Cursor, env: Env, scope: Scope): Task<Outcome | null> {
    const holds = this.quickTest(first, cur, env, scope, true) ?? ((yield this.test(first, cur, env, scope)) as boolean);
    if (this.tracer) this.tracer.effect(first, { kind: 'test', holds });
    const next = cur.nodes[cur.i];
    if (!next) throw new UsagiError('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', first);
    if (next.kind === 'block') {
      cur.i++;
      if (!holds) return null;
      const outcome = (yield this.block(next.body, env, scope)) as Outcome;
      return outcome.kind === 'done' ? null : outcome;
    }
    if (!holds) this.skip(cur, env, scope);
    return null;
  }

  private *test(first: Token, cur: Cursor, env: Env, scope: Scope): Task<boolean> {
    const ops = [(first.word as { keyword: Keyword }).keyword];
    for (; this.comparisonAt(cur.nodes, cur.i); cur.i++) ops.push(((cur.nodes[cur.i] as Token).word as { keyword: Keyword }).keyword);
    const left = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    const right = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    return ops.some((op) => this.compare(op, left, right, first));
  }

  private skip(cur: Cursor, env: Env, scope: Scope): void {
    const node = cur.nodes[cur.i++];
    if (node.kind === 'block' || node.kind === 'func') return;
    if (node.kind === 'lambda') throw new UsagiError('익명 함수만 덩그러니 있네... 변수에 바인딩하거나 인자로 넘기면 돼', node);
    const word = node.word;
    if (word.kind === 'funcCall' || word.kind === 'varCall' || word.kind === 'tag') {
      this.unused(node);
      cur.i--;
      this.pass(cur, env, scope);
      return;
    }
    if (word.kind !== 'keyword') throw this.misplaced(node);
    const keyword = word.keyword;
    if (PRINTS.has(keyword)) {
      this.pass(cur, env, scope);
    } else if (keyword === 'check') {
      this.pass(cur, env, scope);
      this.pass(cur, env, scope);
    } else if (keyword === 'return') {
      if (this.returns(node, cur)) this.pass(cur, env, scope);
    } else if (keyword === 'assignment') {
      pattern(cur, node, [], this.words.lang, '코드가');
      this.pass(cur, env, scope);
    } else if (keyword === 'match') {
      cur.i--;
      this.pass(cur, env, scope);
    } else if (COMPARISONS.has(keyword)) {
      cur.i = this.chain(cur.nodes, cur.i);
      this.pass(cur, env, scope);
      this.pass(cur, env, scope);
      if (!cur.nodes[cur.i]) throw new UsagiError('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', node);
      this.skip(cur, env, scope);
    } else if (this.isStatementOperator(keyword)) {
      this.unused(node);
      cur.i--;
      this.pass(cur, env, scope);
    } else {
      throw this.misplaced(node);
    }
  }

  private pass(cur: Cursor, env: Env, scope: Scope): void {
    if (this.value(cur, env, scope, false) !== undefined) return;
    const node = this.next(cur);
    const word = node.word;
    switch (word.kind) {
      case 'tag':
        this.pass(cur, env, scope);
        return;
      case 'funcCall':
      case 'varCall': {
        const fn = this.callee(node, env, scope);
        const arity = this.arity(fn);
        for (let k = 0; k < arity; k++) {
          this.argument(node, arity, k, cur);
          this.pass(cur, env, scope);
        }
        return;
      }
      case 'keyword': {
        const keyword = word.keyword;
        if (keyword === 'match') {
          this.pass(cur, env, scope);
          this.arms(node, cur);
          return;
        }
        if (keyword === 'guard') throw this.misplaced(node);
        const arity = COMPARISONS.has(keyword) ? 4 : OPERATORS.get(keyword);
        if (arity === undefined) break;
        if (arity === 4) cur.i = this.chain(cur.nodes, cur.i);
        for (let k = 0; k < arity; k++) this.pass(cur, env, scope);
        return;
      }
    }
    throw this.invalid(node);
  }

  private next(cur: Cursor): Token {
    const node = cur.nodes[cur.i++];
    if (!node) throw new UsagiError('값이 와야 하는데 코드가 끝나 버렸어!', cur.nodes[cur.nodes.length - 1]);
    if (node.kind !== 'token') throw new UsagiError('여기엔 값이 와야 한대!', node);
    return node;
  }

  private invalid(node: Token): UsagiError {
    if (node.word.kind === 'unknown') return new UsagiError(`'${node.text}'... 우사기는 그런 말 안 하잖아!`, node);
    return new UsagiError(`'${node.text}'... 여기엔 값이 와야 한대!`, node);
  }

  private argument(at: Token, arity: number, count: number, cur: Cursor): void {
    const next = cur.nodes[cur.i];
    if (this.ends(next)) throw new UsagiError(`'${at.text}'에 넘길 인자가 모자라! 매개변수는 ${arity}개인데 인자는 ${count}개야. 마저 넘겨 보자`, at);
    this.reaches(at, next);
  }

  private returns(at: Token, cur: Cursor): boolean {
    const next = cur.nodes[cur.i];
    return this.startsExpr(next) && next!.line === at.line;
  }

  private *tail(cur: Cursor, env: Env, scope: Scope): Task<Outcome> {
    let finish: Cursor[] | null = null;
    let outcome: Outcome;
    for (;;) {
      const node = cur.nodes[cur.i];
      const word = node?.kind === 'token' ? node.word : null;
      if (word?.kind === 'funcCall' || word?.kind === 'varCall') {
        cur.i++;
        const fn = this.callee(node as Token, env, scope);
        const args = this.quickArgs(fn, node as Token, cur, env, scope, true) ?? ((yield this.args(fn, node as Token, cur, env, scope)) as Value[]);
        outcome = { kind: 'tail', fn, args, at: node as Token };
        break;
      }
      if (word?.kind === 'keyword' && word.keyword === 'pipe') {
        outcome = (yield this.piped(node as Token, cur, env, scope)) as Outcome;
        break;
      }
      if (word?.kind === 'keyword' && word.keyword === 'match') {
        cur.i++;
        const value = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
        const arms = this.arms(node as Token, cur);
        const picked = this.quickPick(node as Token, value, arms, env, scope);
        const arm = typeof picked === 'number' ? ((yield this.pick(node as Token, value, arms, env, scope, picked)) as Arm) : picked;
        if (finish) finish.push(arm.cur);
        else finish = [arm.cur];
        cur = arm.cur;
        env = arm.env;
        const quick = this.quickTail(cur, env, scope);
        if (quick.kind !== 'resume') {
          outcome = quick;
        } else if (quick.after) {
          outcome = (yield this.resume(quick)) as Outcome;
        } else {
          cur = quick.cur;
          env = quick.env;
          if (!quick.value) continue;
          outcome = { kind: 'return', value: (yield this.expr(cur, env, scope)) as Value };
        }
        break;
      }
      if (word?.kind === 'keyword' && COMPARISONS.has(word.keyword)) {
        cur.i++;
        if (this.quickTest(node as Token, cur, env, scope, true) ?? ((yield this.test(node as Token, cur, env, scope)) as boolean)) {
          const quick = this.quickTail(cur, env, scope);
          outcome = quick.kind === 'resume' ? ((yield this.resume(quick)) as Outcome) : quick;
          this.pass(cur, env, scope);
          break;
        }
        this.pass(cur, env, scope);
        continue;
      }
      outcome = { kind: 'return', value: this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value) };
      break;
    }
    if (finish) for (let k = finish.length - 1; k >= 0; k--) this.finished(finish[k]);
    return outcome;
  }

  private *resume(resume: Resume): Task<Outcome> {
    const { cur, env, scope } = resume;
    const outcome: Outcome = resume.value ? { kind: 'return', value: (yield this.expr(cur, env, scope)) as Value } : ((yield this.tail(cur, env, scope)) as Outcome);
    this.after(resume.after, scope);
    return outcome;
  }

  private after(list: After[] | null, scope: Scope): void {
    if (!list) return;
    for (let k = list.length - 1; k >= 0; k--) {
      const { cur, env, skip } = list[k];
      if (skip) this.pass(cur, env, scope);
      else this.finished(cur);
    }
  }

  private defer(list: After[] | null, cur: Cursor, env: Env, skip: boolean): After[] {
    const entry = { cur, env, skip };
    if (!list) return [entry];
    list.push(entry);
    return list;
  }

  private *piped(at: Token, cur: Cursor, env: Env, scope: Scope): Task<Outcome> {
    cur.i++;
    const value = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    const fn = this.function(this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value), 1, at);
    return { kind: 'tail', fn, args: [value], at };
  }

  private value(cur: Cursor, env: Env, scope: Scope, live: boolean): Value | undefined {
    const node = cur.nodes[cur.i];
    if (node?.kind === 'lambda') {
      cur.i++;
      return live ? this.lambda(node, env, scope) : 0n;
    }
    if (node?.kind !== 'token') return undefined;
    const word = node.word;
    switch (word.kind) {
      case 'number':
        cur.i++;
        return word.value;
      case 'atom':
        cur.i++;
        return { kind: 'atom', index: word.index };
      case 'variable': {
        cur.i++;
        if (!live) return 0n;
        const value = this.lookup(env, word.slot);
        if (value === undefined) throw this.unbound(node, word.slot);
        return value;
      }
      case 'funcRef':
        cur.i++;
        return live ? this.find(scope, word.index, node) : 0n;
      case 'tag':
      case 'keyword':
        if (this.plain(cur.nodes, cur.i) < 0) return undefined;
        cur.i++;
        return this.compute(node, cur, env, scope, live);
      default:
        return undefined;
    }
  }

  private compute(node: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): Value {
    const word = node.word;
    if (word.kind === 'tag') {
      const value = this.value(cur, env, scope, live)!;
      return live ? this.build([{ kind: 'atom', index: word.index }, value]) : 0n;
    }
    const keyword = (word as { keyword: Keyword }).keyword;
    if (keyword === 'reference') {
      const fn = this.reference(node, cur);
      return live ? fn : 0n;
    }
    if (COMPARISONS.has(keyword)) {
      const holds = this.decide(node, cur, env, scope, live);
      const yes = this.value(cur, env, scope, live && holds)!;
      const no = this.value(cur, env, scope, live && !holds)!;
      return holds ? yes : no;
    }
    const arity = OPERATORS.get(keyword)!;
    const args = new Array<Value>(arity);
    for (let k = 0; k < arity; k++) args[k] = this.value(cur, env, scope, live)!;
    return live ? this.operate(keyword, args, node) : 0n;
  }

  private plain(nodes: Node[], i: number): number {
    const node = nodes[i];
    if (node?.kind !== 'token') return node?.kind === 'lambda' ? i + 1 : -1;
    if (node.size === undefined) {
      const end = this.extent(nodes, i);
      node.size = end < 0 ? -1 : end - i;
    }
    return node.size < 0 ? -1 : i + node.size;
  }

  private extent(nodes: Node[], i: number): number {
    const node = nodes[i];
    const word = (node as Token).word;
    if (word.kind === 'number' || word.kind === 'atom' || word.kind === 'variable' || word.kind === 'funcRef') return i + 1;
    if (word.kind === 'tag') return this.plain(nodes, i + 1);
    if (word.kind !== 'keyword') return -1;
    if (word.keyword === 'reference') {
      let j = i + 1;
      while (this.comparisonAt(nodes, j)) j++;
      return j > i + 1 ? j : Math.min(i + 2, nodes.length);
    }
    if (COMPARISONS.has(word.keyword)) return this.operands(nodes, this.chain(nodes, i + 1), 4);
    const arity = OPERATORS.get(word.keyword);
    if (arity === undefined || CALLERS.has(word.keyword)) return -1;
    return this.operands(nodes, i + 1, arity);
  }

  private operands(nodes: Node[], i: number, count: number): number {
    let j = i;
    for (let k = 0; k < count && j >= 0; k++) j = this.plain(nodes, j);
    return j;
  }

  private chain(nodes: Node[], i: number): number {
    let j = i;
    while (this.comparisonAt(nodes, j)) j++;
    return j;
  }

  private comparisonAt(nodes: Node[], i: number): boolean {
    const node = nodes[i];
    return node?.kind === 'token' && this.isComparison(node);
  }

  private decide(first: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): boolean {
    const ops = [(first.word as { keyword: Keyword }).keyword];
    for (; this.comparisonAt(cur.nodes, cur.i); cur.i++) ops.push(((cur.nodes[cur.i] as Token).word as { keyword: Keyword }).keyword);
    const left = this.value(cur, env, scope, live)!;
    const right = this.value(cur, env, scope, live)!;
    return live && ops.some((op) => this.compare(op, left, right, first));
  }

  private quickTest(first: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): boolean | undefined {
    if (this.operands(cur.nodes, this.chain(cur.nodes, cur.i), 2) < 0) return undefined;
    return this.decide(first, cur, env, scope, live);
  }

  private argsEnd(fn: Func, nodes: Node[], i: number): number {
    let j = i;
    for (let k = this.arity(fn); k > 0 && j >= 0; k--) j = this.plain(nodes, j);
    return j;
  }

  private quickArgs(fn: Func, at: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): Value[] | undefined {
    if (this.argsEnd(fn, cur.nodes, cur.i) < 0) return undefined;
    const arity = this.arity(fn);
    const values = new Array<Value>(arity);
    for (let k = 0; k < arity; k++) {
      this.reaches(at, cur.nodes[cur.i]);
      values[k] = this.value(cur, env, scope, live)!;
    }
    return values;
  }

  private quickTail(cur: Cursor, env: Env, scope: Scope): Outcome | Resume {
    let after: After[] | null = null;
    for (;;) {
      const node = cur.nodes[cur.i];
      const word = node?.kind === 'token' ? node.word : null;
      if (word?.kind === 'funcCall' || word?.kind === 'varCall') {
        const fn = this.callee(node as Token, env, scope);
        if (this.argsEnd(fn, cur.nodes, cur.i + 1) < 0) break;
        cur.i++;
        const outcome: Outcome = { kind: 'tail', fn, args: this.quickArgs(fn, node as Token, cur, env, scope, true)!, at: node as Token };
        this.after(after, scope);
        return outcome;
      }
      if (word?.kind === 'keyword' && COMPARISONS.has(word.keyword)) {
        if (this.operands(cur.nodes, this.chain(cur.nodes, cur.i + 1), 2) < 0) break;
        cur.i++;
        if (this.decide(node as Token, cur, env, scope, true)) after = this.defer(after, cur, env, true);
        else this.pass(cur, env, scope);
        continue;
      }
      if (word?.kind === 'keyword' && word.keyword === 'match') {
        const end = this.plain(cur.nodes, cur.i + 1);
        const block = end < 0 ? undefined : cur.nodes[end];
        if (block?.kind !== 'block' || !this.branchesOf(block)?.quick) break;
        cur.i++;
        const value = this.value(cur, env, scope, true)!;
        const arm = this.quickPick(node as Token, value, this.arms(node as Token, cur), env, scope) as Arm;
        after = this.defer(after, arm.cur, null, false);
        cur = arm.cur;
        env = arm.env;
        continue;
      }
      if (word?.kind === 'keyword' && word.keyword === 'pipe') break;
      const value = this.value(cur, env, scope, true);
      if (value === undefined) return { kind: 'resume', cur, env, scope, value: true, after };
      this.after(after, scope);
      return { kind: 'return', value };
    }
    return { kind: 'resume', cur, env, scope, value: false, after };
  }

  private expr(cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const node = this.next(cur);
    const word = node.word;
    switch (word.kind) {
      case 'tag':
        return this.tagged(word.index, cur, env, scope);
      case 'funcCall':
      case 'varCall': {
        const fn = this.callee(node, env, scope);
        const args = this.quickArgs(fn, node, cur, env, scope, true);
        if (!args) return this.applied(fn, node, cur, env, scope);
        const quick = this.quick(fn, args);
        return quick === undefined ? this.call(fn, args, node) : this.constant(quick);
      }
      case 'keyword': {
        const keyword = word.keyword;
        if (keyword === 'match') return this.match(node, cur, env, scope);
        if (keyword === 'guard') throw this.misplaced(node);
        if (COMPARISONS.has(keyword)) return this.choose(node, cur, env, scope);
        const arity = OPERATORS.get(keyword);
        if (arity === undefined) break;
        if (CALLERS.has(keyword) && this.operands(cur.nodes, cur.i, arity) >= 0) {
          const args = new Array<Value>(arity);
          for (let k = 0; k < arity; k++) args[k] = this.value(cur, env, scope, true)!;
          return this.perform(keyword, args, node);
        }
        return this.operation(keyword, arity, node, cur, env, scope);
      }
    }
    throw this.invalid(node);
  }

  private *constant(value: Value): Task<Value> {
    return value;
  }

  private *tagged(index: number, cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const value = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    return this.build([{ kind: 'atom', index }, value]);
  }

  private *applied(fn: Func, at: Token, cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const args = (yield this.args(fn, at, cur, env, scope)) as Value[];
    return this.quick(fn, args) ?? ((yield this.call(fn, args, at)) as Value);
  }

  private *operation(keyword: Keyword, arity: number, at: Token, cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const args = new Array<Value>(arity);
    for (let k = 0; k < arity; k++) args[k] = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    return CALLERS.has(keyword) ? ((yield this.perform(keyword, args, at)) as Value) : this.operate(keyword, args, at);
  }

  private reference(at: Token, cur: Cursor): Builtin {
    const node = cur.nodes[cur.i];
    const word = node?.kind === 'token' ? node.word : null;
    if (node?.kind === 'token' && this.isComparison(node)) {
      const ops: Keyword[] = [];
      const names: string[] = [];
      for (let next = cur.nodes[cur.i]; next?.kind === 'token' && this.isComparison(next); next = cur.nodes[++cur.i]) {
        ops.push((next.word as { keyword: Keyword }).keyword);
        names.push(next.text);
      }
      return { kind: 'builtin', name: names.join(' '), ops, arity: 2, bound: [], at: node };
    }
    if (node?.kind === 'token' && word?.kind === 'tag') {
      cur.i++;
      const name = this.words.atomName(word.index) + this.words.lang.FunctionCallSuffix;
      return { kind: 'builtin', name, ops: [], arity: 1, bound: [], at: node, tag: { kind: 'atom', index: word.index } };
    }
    const arity = word?.kind === 'keyword' ? OPERATORS.get(word.keyword) : undefined;
    if (node?.kind !== 'token' || word?.kind !== 'keyword' || !arity) {
      const hint = word?.kind === 'number' ? `. 음수라면 '${at.text}${(node as Token).text}'처럼 붙여 쓰면 돼` : '';
      throw new UsagiError(`'${at.text}' 다음엔 인자를 받는 키워드나 생성자가 와야 한대${hint}`, node ?? at);
    }
    cur.i++;
    return { kind: 'builtin', name: node.text, ops: [word.keyword], arity, bound: [], at: node };
  }

  private apply(fn: Builtin, args: Value[]): Value {
    const values = [...fn.bound, ...args];
    if (fn.tag) return this.build([fn.tag, values[0]]);
    if (COMPARISONS.has(fn.ops[0])) return fn.ops.some((op) => this.compare(op, values[0], values[1], fn.at)) ? 1n : 0n;
    return this.operate(fn.ops[0], values, fn.at);
  }

  private *choose(first: Token, cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const holds = this.quickTest(first, cur, env, scope, true) ?? ((yield this.test(first, cur, env, scope)) as boolean);
    if (!holds) this.pass(cur, env, scope);
    const value = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    if (holds) this.pass(cur, env, scope);
    return value;
  }

  private *match(at: Token, cur: Cursor, env: Env, scope: Scope): Task<Value> {
    const value = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    const arms = this.arms(at, cur);
    const picked = this.quickPick(at, value, arms, env, scope);
    const arm = typeof picked === 'number' ? ((yield this.pick(at, value, arms, env, scope, picked)) as Arm) : picked;
    const result = this.value(arm.cur, arm.env, scope, true) ?? ((yield this.expr(arm.cur, arm.env, scope)) as Value);
    this.finished(arm.cur);
    return result;
  }

  private arms(at: Token, cur: Cursor): Node[][] {
    const block = cur.nodes[cur.i];
    const { BlockStart, BlockEnd } = this.words.lang;
    if (block?.kind !== 'block') throw new UsagiError(`'${at.text}' 다음엔 값 하나와 '${BlockStart}' … '${BlockEnd}' 블록이 와야 한대!`, block ?? at);
    cur.i++;
    const known = this.branchesOf(block);
    if (known) return known.arms;
    const [first] = block.body;
    if (!first) throw new UsagiError('분기가 하나도 없네! 패턴과 값을 한 줄에 하나씩 써 보자', block);
    throw new UsagiError(`분기는 '${BlockStart}' 다음 줄부터 한 줄에 하나씩 써 보자`, first);
  }

  private branchesOf(block: Block): Branches | null {
    let known = this.branches.get(block);
    if (known === undefined) {
      known = this.divide(block);
      this.branches.set(block, known);
    }
    return known;
  }

  private divide(block: Block): Branches | null {
    const arms = splitArms(block);
    return arms && { arms, quick: arms.every((nodes) => this.plainArm(nodes)) };
  }

  private plainArm(nodes: Node[]): boolean {
    const i = this.patternEnd(nodes, 0);
    if (i < 0) return false;
    const node = nodes[i];
    if (node?.kind !== 'token' || node.word.kind !== 'keyword' || node.word.keyword !== 'guard') return true;
    return this.comparisonAt(nodes, i + 1) && this.operands(nodes, this.chain(nodes, i + 1), 2) >= 0;
  }

  private patternEnd(nodes: Node[], i: number): number {
    const node = nodes[i];
    if (node?.kind !== 'token') return -1;
    const word = node.word;
    if (word.kind === 'number' || word.kind === 'atom' || word.kind === 'variable') return i + 1;
    if (word.kind === 'tag') return this.patternEnd(nodes, i + 1);
    if (word.kind !== 'keyword') return -1;
    if (word.keyword === 'wildcard' || word.keyword === 'empty') return i + 1;
    if (word.keyword === 'assignment') {
      const bound = nodes[i + 1];
      return bound?.kind === 'token' && bound.word.kind === 'variable' ? this.patternEnd(nodes, i + 2) : -1;
    }
    if (word.keyword !== 'cons' && word.keyword !== 'or') return -1;
    const head = this.patternEnd(nodes, i + 1);
    return head < 0 ? -1 : this.patternEnd(nodes, head);
  }

  private quickPick(at: Token, value: Value, arms: Node[][], env: Env, scope: Scope): Arm | number {
    for (let k = 0; k < arms.length; k++) {
      const cur = { nodes: arms[k], i: 0 };
      const bound = this.fits(pattern(cur, at, [], this.words.lang), value, env);
      if (bound === undefined) continue;
      const first = this.guarded(cur);
      if (first) {
        if (this.operands(cur.nodes, this.chain(cur.nodes, cur.i), 2) < 0) return k;
        if (!this.decide(first, cur, bound, scope, true)) continue;
      }
      return this.chosen(cur, bound, env, k);
    }
    throw this.unmatched(value, at);
  }

  private *pick(at: Token, value: Value, arms: Node[][], env: Env, scope: Scope, from: number): Task<Arm> {
    for (let k = from; k < arms.length; k++) {
      const cur = { nodes: arms[k], i: 0 };
      const bound = this.fits(pattern(cur, at, [], this.words.lang), value, env);
      if (bound === undefined) continue;
      const first = this.guarded(cur);
      if (first && !(this.quickTest(first, cur, bound, scope, true) ?? ((yield this.test(first, cur, bound, scope)) as boolean))) continue;
      return this.chosen(cur, bound, env, k);
    }
    throw this.unmatched(value, at);
  }

  private chosen(cur: Cursor, env: Env, outer: Env, index: number): Arm {
    if (cur.i >= cur.nodes.length) throw new UsagiError('분기에 결과가 없네! 패턴 다음에 값을 써 보자', cur.nodes[0]);
    if (this.tracer) this.tracer.arm(cur.nodes[0], env, outer, index);
    return { cur, env };
  }

  private unmatched(value: Value, at: Token): UsagiError {
    return new UsagiError(`맞는 분기가 없네... ${this.show(value)} 말이야! 마지막 분기를 '${this.words.lang.Wildcard}'로 두면 돼`, at);
  }

  private guarded(cur: Cursor): Token | null {
    const node = cur.nodes[cur.i];
    if (node?.kind !== 'token' || node.word.kind !== 'keyword' || node.word.keyword !== 'guard') return null;
    cur.i++;
    const first = cur.nodes[cur.i];
    if (first?.kind !== 'token' || !this.isComparison(first)) throw new UsagiError(`'${node.text}' 다음엔 비교 연산자와 두 값이 와야 한대!`, node);
    cur.i++;
    return first;
  }

  private finished(cur: Cursor): void {
    const rest = cur.nodes[cur.i];
    if (rest) throw new UsagiError('분기 하나에 값이 더 있네! 분기는 한 줄에 하나씩 써 보자', rest);
  }

  private fits(shape: Shape, value: Value, env: Env): Env | undefined {
    if (shape.kind === 'any') return env;
    if (shape.kind === 'bind') return { slot: shape.slot, value, next: env };
    if (shape.kind === 'value') return this.same(shape.value, value) ? env : undefined;
    if (shape.kind === 'as') return this.fits(shape.shape, value, { slot: shape.slot, value, next: env });
    if (shape.kind === 'or') return this.fits(shape.left, value, env) ?? this.fits(shape.right, value, env);
    if (typeof value !== 'object' || value.kind !== 'cons') return undefined;
    const head = this.fits(shape.head, value.head, env);
    return head === undefined ? undefined : this.fits(shape.tail, value.tail, head);
  }

  private destructure(at: Token, shape: Shape, value: Value, env: Env): Env {
    const bound = this.fits(shape, value, env);
    if (bound !== undefined) {
      if (this.tracer) this.tracer.effect(at, { kind: 'bind', before: env, after: bound });
      return bound;
    }
    throw new UsagiError(`패턴에 안 맞는 값이네... ${this.show(value)} 말이야! 어떤 값이 올지 모르면 '${this.words.lang.Match}'로 나눠 보자`, at);
  }

  private check(at: Token, actual: Value, expected: Value): void {
    if (this.same(actual, expected)) {
      if (this.tracer) this.tracer.effect(at, { kind: 'check' });
      return;
    }
    throw new UsagiError(`확인해 보니 달라! 나와야 하는 값은 ${this.show(expected)}, 나온 값은 ${this.show(actual)} 말이야!`, at);
  }

  private operate(keyword: Keyword, args: Value[], at: Token): Value {
    switch (keyword) {
      case 'input':
        return BigInt(this.io.read());
      case 'readLine': {
        const line = this.line();
        return line ? this.build([line]) : EMPTY;
      }
      case 'readLines': {
        const lines: Value[] = [];
        for (let line = this.line(); line; line = this.line()) lines.push(line);
        return this.build(lines);
      }
      case 'arguments':
        return this.build((this.io.args ?? []).map((arg) => this.string(arg)));
      case 'show':
        return this.string(this.show(args[0]));
      case 'peek':
        this.io.peek?.(noted(this.show(args[0]), at));
        return args[0];
      case 'parse':
        return this.parse(this.items(args[0], at));
      case 'split':
        return this.split(args[0], this.items(args[1], at));
      case 'join':
        return this.join(this.items(args[0], at), this.items(args[1], at), at);
      case 'crash': {
        const message = this.text(args[0], at);
        throw new UsagiError(message ? `여기서 멈추래! ${message}` : '여기서 멈추래!', at);
      }
      case 'empty':
        return EMPTY;
      case 'cons':
        return { kind: 'cons', head: args[0], tail: this.list(args[1], at) };
      case 'head':
        return this.filled(args[0], at, '첫 원소가').head;
      case 'tail':
        return this.filled(args[0], at, '나머지가').tail;
      case 'range':
        return this.range(this.integer(args[0], at), this.integer(args[1], at));
      case 'length':
        return BigInt(this.items(args[0], at).length);
      case 'reverse':
        return this.items(args[0], at).reduce<List>((tail, head) => ({ kind: 'cons', head, tail }), EMPTY);
      case 'append':
        return this.build(this.items(args[0], at), this.list(args[1], at));
      case 'take': {
        const count = this.count(args[0], at);
        const items: Value[] = [];
        for (let list = this.list(args[1], at); list.kind === 'cons' && BigInt(items.length) < count; list = list.tail) items.push(list.head);
        return this.build(items);
      }
      case 'drop': {
        let count = this.count(args[0], at);
        let list = this.list(args[1], at);
        for (; count > 0n && list.kind === 'cons'; count--) list = list.tail;
        return list;
      }
      case 'zip': {
        const left = this.items(args[0], at);
        const right = this.items(args[1], at);
        return this.build(left.slice(0, right.length).map((item, k) => this.build([item, right[k]])));
      }
      case 'partial': {
        const fn = this.func(args[0], at);
        if (this.arity(fn) === 0) throw new UsagiError(`'${at.text}'에 넘긴 함수는 매개변수가 1개 이상이어야 한대!`, at);
        return this.partial(fn, args[1]);
      }
      case 'compose':
        return { kind: 'composed', name: at.text, first: this.func(args[0], at), then: this.function(args[1], 1, at) };
      case 'isInteger':
        return typeof args[0] === 'bigint' ? 1n : 0n;
      case 'isList':
        return this.isList(args[0]) ? 1n : 0n;
      case 'isAtom':
        return this.isAtom(args[0]) ? 1n : 0n;
      case 'isFunction':
        return this.isFunc(args[0]) ? 1n : 0n;
      case 'flip': {
        const fn = this.func(args[0], at);
        if (this.arity(fn) < 2) throw new UsagiError(`'${at.text}'에 넘긴 함수는 매개변수가 2개 이상이어야 한대!`, at);
        return { kind: 'flipped', name: at.text, fn, bound: [] };
      }
      case 'isDict':
        return this.isDict(args[0]) ? 1n : 0n;
      case 'dict':
        return NOTHING;
      case 'put': {
        const dict = this.dict(args[2], at);
        return { kind: 'dict', root: put(dict.root, this.key(args[0], at), args[1]) };
      }
      case 'get': {
        const dict = this.dict(args[1], at);
        const found = get(dict.root, this.key(args[0], at));
        return found === undefined ? EMPTY : { kind: 'cons', head: found, tail: EMPTY };
      }
      case 'remove': {
        const dict = this.dict(args[1], at);
        const root = remove(dict.root, this.key(args[0], at));
        return root === dict.root ? dict : { kind: 'dict', root };
      }
      case 'entries':
        return this.build(pairs(this.dict(args[0], at).root).map(([key, value]) => this.build([key, value])));
      case 'fromEntries': {
        let root: Tree = null;
        for (const item of this.items(args[0], at)) {
          const [key, value] = this.pair(item, at);
          root = put(root, this.key(key, at), value);
        }
        return { kind: 'dict', root };
      }
      default:
        return this.arithmetic(keyword, args[0], args[1], at);
    }
  }

  private *perform(keyword: Keyword, args: Value[], at: Token): Task<Value> {
    if (keyword === 'import') return (yield this.import(args[0], at)) as Value;
    if (keyword === 'pipe') {
      const fn = this.function(args[1], 1, at);
      return this.quick(fn, [args[0]]) ?? ((yield this.call(fn, [args[0]], at)) as Value);
    }
    if (keyword === 'fold') {
      const fn = this.function(args[0], 2, at);
      let acc = args[1];
      for (const item of this.items(args[2], at)) acc = this.quick(fn, [acc, item]) ?? ((yield this.call(fn, [acc, item], at)) as Value);
      return acc;
    }
    if (keyword === 'sort') {
      const fn = this.function(args[0], 2, at);
      let sorted = this.items(args[1], at);
      for (let width = 1; width < sorted.length; width *= 2) {
        const merged: Value[] = [];
        for (let start = 0; start < sorted.length; start += 2 * width) {
          const middle = Math.min(start + width, sorted.length);
          const end = Math.min(start + 2 * width, sorted.length);
          let i = start;
          let j = middle;
          while (i < middle && j < end) {
            const pair = [sorted[j], sorted[i]];
            const result = this.quick(fn, pair) ?? ((yield this.call(fn, pair, at)) as Value);
            merged.push(this.before(result, at) ? sorted[j++] : sorted[i++]);
          }
          while (i < middle) merged.push(sorted[i++]);
          while (j < end) merged.push(sorted[j++]);
        }
        sorted = merged;
      }
      return this.build(sorted);
    }
    const fn = this.function(args[0], 1, at);
    const items: Value[] = [];
    for (let list = this.list(args[1], at); list.kind === 'cons'; list = list.tail) {
      const result = this.quick(fn, [list.head]) ?? ((yield this.call(fn, [list.head], at)) as Value);
      if (keyword === 'map') {
        items.push(result);
      } else if (keyword === 'flatMap') {
        for (let part = this.yielded(result, at); part.kind === 'cons'; part = part.tail) items.push(part.head);
      } else {
        const holds = this.integer(result, at) !== 0n;
        if (keyword === 'filter') {
          if (holds) items.push(list.head);
        } else if (keyword === 'all') {
          if (!holds) return 0n;
        } else if (holds) {
          return keyword === 'any' ? 1n : this.build([list.head]);
        }
      }
    }
    if (keyword === 'any') return 0n;
    if (keyword === 'all') return 1n;
    return this.build(items);
  }

  private line(): List | null {
    const codes: bigint[] = [];
    let code = this.io.read();
    if (code < 0) return null;
    for (; code >= 0 && code !== 10; code = this.io.read()) codes.push(BigInt(code));
    if (codes[codes.length - 1] === 13n) codes.pop();
    return this.build(codes);
  }

  private string(text: string): List {
    return this.build([...text].map((ch) => BigInt(ch.codePointAt(0)!)));
  }

  private parse(items: Value[]): List {
    const digits = items.map((item) => (typeof item === 'bigint' && item >= 0n && item <= 0x10ffffn ? String.fromCodePoint(Number(item)) : '\0')).join('');
    return /^[+-]?[0-9]+$/.test(digits) ? this.build([BigInt(digits)]) : EMPTY;
  }

  private split(separator: Value, items: Value[]): List {
    const pieces: Value[] = [];
    let piece: Value[] = [];
    for (const item of items) {
      if (this.same(item, separator)) {
        pieces.push(this.build(piece));
        piece = [];
      } else {
        piece.push(item);
      }
    }
    pieces.push(this.build(piece));
    return this.build(pieces);
  }

  private join(separator: Value[], lists: Value[], at: Token): List {
    const items: Value[] = [];
    lists.forEach((list, k) => {
      if (!this.isList(list)) throw new UsagiError(`'${at.text}'로 이을 원소는 리스트여야 하는데 ${this.kind(list)} 있네!`, at);
      if (k > 0) items.push(...separator);
      for (let rest: List = list; rest.kind === 'cons'; rest = rest.tail) items.push(rest.head);
    });
    return this.build(items);
  }

  private isDict(value: Value): value is Dict {
    return typeof value === 'object' && value.kind === 'dict';
  }

  private dict(value: Value, at: Token): Dict {
    if (this.isDict(value)) return value;
    throw new UsagiError(`'${at.text}'에는 딕셔너리가 와야 하는데 ${this.kind(value)} 왔네!`, at);
  }

  private key(value: Value, at: Token): Value {
    if (keyable(value)) return value;
    throw new UsagiError(`'${at.text}'... 함수는 딕셔너리 키가 될 수 없대! 키로는 정수, 아톰, 리스트, 딕셔너리를 쓰면 돼`, at);
  }

  private pair(item: Value, at: Token): [Value, Value] {
    const list = this.isList(item) ? this.items(item, at) : null;
    if (list?.length === 2) return [list[0], list[1]];
    const shown = list ? `원소가 ${list.length}개인 리스트가` : this.kind(item);
    throw new UsagiError(`'${at.text}'에 넘긴 리스트의 원소는 [키, 값] 쌍이어야 하는데 ${shown} 있네!`, at);
  }

  private isAtom(value: Value): value is Atom {
    return typeof value === 'object' && value.kind === 'atom';
  }

  private isList(value: Value): value is List {
    return typeof value === 'object' && (value.kind === 'cons' || value.kind === 'empty');
  }

  private list(value: Value, at: Token): List {
    if (this.isList(value)) return value;
    throw new UsagiError(`'${at.text}'에는 리스트가 와야 하는데 ${this.kind(value)} 왔네!`, at);
  }

  private yielded(value: Value, at: Token): List {
    if (this.isList(value)) return value;
    throw new UsagiError(`'${at.text}'에 넘긴 함수는 리스트를 반환해야 하는데 ${this.kind(value)} 나왔네!`, at);
  }

  private count(value: Value, at: Token): bigint {
    const count = this.integer(value, at);
    if (count < 0n) throw new UsagiError(`'${at.text}'에는 0 이상의 수가 와야 하는데 ${this.subject(count)} 왔네!`, at);
    return count;
  }

  private before(result: Value, at: Token): boolean {
    if (result === 1n || result === 0n) return result === 1n;
    const shown = typeof result === 'bigint' ? this.subject(result) : this.kind(result);
    throw new UsagiError(`'${at.text}'에 넘긴 함수는 1이나 0을 반환해야 하는데 ${shown} 나왔네!`, at);
  }

  private subject(value: bigint): string {
    return `${value}${'2459'.includes(String(value).slice(-1)) ? '가' : '이'}`;
  }

  private filled(value: Value, at: Token, part: string): Extract<List, { kind: 'cons' }> {
    const list = this.list(value, at);
    if (list.kind === 'empty') throw new UsagiError(`'${at.text}'... 빈 리스트에는 ${part} 없어!`, at);
    return list;
  }

  private items(value: Value, at: Token): Value[] {
    const items: Value[] = [];
    for (let list = this.list(value, at); list.kind === 'cons'; list = list.tail) items.push(list.head);
    return items;
  }

  private build(items: Value[], tail: List = EMPTY): List {
    let list = tail;
    for (let k = items.length - 1; k >= 0; k--) list = { kind: 'cons', head: items[k], tail: list };
    return list;
  }

  private range(from: bigint, to: bigint): List {
    let list = EMPTY;
    for (let k = to; k >= from; k--) list = { kind: 'cons', head: k, tail: list };
    return list;
  }

  private func(value: Value, at: Token): Func {
    if (this.isFunc(value)) return value;
    throw new UsagiError(`'${at.text}'에는 함수가 와야 하는데 ${this.kind(value)} 왔네!`, at);
  }

  private function(value: Value, arity: number, at: Token): Func {
    const fn = this.func(value, at);
    const actual = this.arity(fn);
    if (actual !== arity) throw new UsagiError(`'${at.text}'에 넘긴 함수는 매개변수가 ${arity}개여야 하는데 ${actual}개네!`, at);
    return fn;
  }

  private isFunc(value: Value): value is Func {
    return isFunc(value);
  }

  private arity(fn: Func): number {
    return arityOf(fn);
  }

  private *args(fn: Func, at: Token, cur: Cursor, env: Env, scope: Scope): Task<Value[]> {
    const arity = this.arity(fn);
    const values = new Array<Value>(arity);
    for (let k = 0; k < arity; k++) {
      this.argument(at, arity, k, cur);
      values[k] = this.value(cur, env, scope, true) ?? ((yield this.expr(cur, env, scope)) as Value);
    }
    return values;
  }

  private ends(node: Node | undefined): boolean {
    return !node || (node.kind === 'token' && node.word.kind === 'keyword' && !this.startsExpr(node));
  }

  private reaches(at: Token, next: Node | undefined): void {
    if (next?.kind !== 'token' || next.line === at.line || next.col !== next.indent || next.indent > at.indent) return;
    if (this.warned.has(at)) return;
    this.warned.add(at);
    this.io.warn?.(warning(`'${at.text}'가 ${next.line}줄의 '${next.text}'까지 인자로 가져간 것 같아. 인자를 빠뜨린 게 아니라면 ${next.line}줄을 더 들여 쓰면 돼`, at));
  }

  private unused(token: Token): void {
    const word = token.word;
    const pure = word.kind === 'tag' || (word.kind === 'keyword' && VALUES.has(word.keyword));
    if (!pure || this.warned.has(token)) return;
    this.warned.add(token);
    const { Return, Print } = this.words.lang;
    this.io.warn?.(warning(`결과를 아무도 안 쓰는 것 같아. '${token.text}' 말이야! 반환하려면 앞에 '${Return}'를, 출력하려면 '${Print}'를 붙이면 돼`, token));
  }

  private partial(fn: Func, value: Value): Func {
    if (fn.kind === 'composed') return { ...fn, first: this.partial(fn.first, value) };
    if (fn.kind === 'builtin') return { ...fn, arity: fn.arity - 1, bound: [...fn.bound, value] };
    if (fn.kind === 'flipped') return { ...fn, bound: [...fn.bound, value] };
    const [slot, ...rest] = fn.params;
    return { ...fn, params: rest, env: { slot, value, next: fn.env } };
  }

  private quick(fn: Func, args: Value[]): Value | undefined {
    if (fn.kind !== 'builtin' || (fn.ops.length > 0 && CALLERS.has(fn.ops[0]))) return undefined;
    return this.apply(fn, args);
  }

  private *call(fn: Func, args: Value[], at?: Token): Task<Value> {
    if (this.depth >= DEPTH) throw new UsagiError(this.tooDeep(), at);
    if (this.depth === this.frames.length) this.frames.length *= 2;
    this.frames[this.depth++] = at;
    if (this.tracer) this.tracer.enter(fn, args, at);
    let result: Value | undefined;
    for (;;) {
      if (fn.kind === 'closure') {
        const cur = { nodes: fn.body, i: 0 };
        let outcome = this.enter(fn, args, cur);
        if (outcome.kind === 'more') {
          outcome = (yield this.sequence(cur, outcome.env, outcome.scope, outcome.first)) as Outcome;
        } else if (outcome.kind === 'resume') {
          const resume = outcome;
          outcome = resume.value ? { kind: 'return', value: (yield this.expr(resume.cur, resume.env, resume.scope)) as Value } : ((yield this.tail(resume.cur, resume.env, resume.scope)) as Outcome);
          this.after(resume.after, resume.scope);
        }
        if (outcome.kind === 'tail') {
          fn = outcome.fn;
          args = outcome.args;
          if (this.tracer) this.tracer.tail(fn, args);
          continue;
        }
        result = outcome.kind === 'return' ? outcome.value : 0n;
        break;
      }
      if (fn.kind === 'composed') {
        const quick = this.quick(fn.first, args);
        if (quick === undefined) {
          const top = this.depth - 1;
          this.frames[top] = undefined;
          args = [(yield this.call(fn.first, args, at)) as Value];
          this.frames[top] = at;
        } else args = [quick];
        fn = fn.then;
        if (this.tracer) this.tracer.tail(fn, args);
        continue;
      }
      if (fn.kind === 'flipped') {
        args = this.swap(fn, args);
        fn = fn.fn;
        if (this.tracer) this.tracer.tail(fn, args);
        continue;
      }
      result = this.quick(fn, args) ?? ((yield this.perform(fn.ops[0], [...fn.bound, ...args], fn.at)) as Value);
      break;
    }
    if (this.tracer) this.tracer.leave(result);
    this.depth--;
    return result;
  }

  private enter(fn: Closure, args: Value[], cur: Cursor): Settled {
    let env = fn.env;
    for (let k = 0; k < fn.params.length; k++) env = { slot: fn.params[k], value: args[k], next: env };
    return this.settle(cur, env, this.hoist(fn.body, env, fn.scope));
  }

  private swap(fn: Flipped, args: Value[]): Value[] {
    const [first, second, ...rest] = [...fn.bound, ...args];
    return [second, first, ...rest];
  }

  private lambda(node: Lambda, env: Env, scope: Scope): Closure {
    return { kind: 'closure', name: this.words.lang.FunctionStart, params: node.params, body: node.body, env, scope };
  }

  private callee(token: Token, env: Env, scope: Scope): Func {
    const word = token.word;
    if (word.kind === 'funcCall') return this.find(scope, word.index, token);
    const value = word.kind === 'varCall' ? this.lookup(env, word.slot) : undefined;
    if (word.kind === 'varCall' && value === undefined) throw this.unbound(token, word.slot);
    if (value !== undefined && this.isFunc(value)) return value;
    throw new UsagiError(`'${token.text}'... 함수가 아니라서 호출할 수 없대!`, token);
  }

  private find(scope: Scope | null, index: number, token: Token): Closure {
    for (let s = scope; s; s = s.parent) {
      const fn = s.table.get(index);
      if (fn) return fn;
    }
    throw new UsagiError(`'${token.text}'... 그런 함수는 없대!`, token);
  }

  private lookup(env: Env, slot: number): Value | undefined {
    for (let e = env; e; e = e.next) if (e.slot === slot) return e.value;
    return undefined;
  }

  private startsExpr(node: Node | undefined): boolean {
    if (!node) return false;
    if (node.kind === 'lambda') return true;
    if (node.kind !== 'token') return false;
    const word = node.word;
    if (word.kind === 'keyword') return OPERATORS.has(word.keyword) || COMPARISONS.has(word.keyword) || word.keyword === 'reference' || word.keyword === 'match';
    return word.kind !== 'unknown' && word.kind !== 'funcDecl' && word.kind !== 'funcEnd';
  }

  private isStatementOperator(keyword: Keyword): boolean {
    return keyword !== 'empty' && keyword !== 'dict' && OPERATORS.has(keyword);
  }

  private isComparison(token: Token): boolean {
    return token.word.kind === 'keyword' && COMPARISONS.has(token.word.keyword);
  }

  private integer(value: Value, at: Token): bigint {
    if (typeof value === 'object') throw new UsagiError(`'${at.text}'에는 정수가 와야 하는데 ${this.kind(value)} 왔네!`, at);
    return value;
  }

  private kind(value: Value): string {
    if (typeof value === 'bigint') return '정수가';
    if (this.isAtom(value)) return '아톰이';
    if (this.isDict(value)) return '딕셔너리가';
    return this.isFunc(value) ? '함수가' : '리스트가';
  }

  private arithmetic(op: Keyword, left: Value, right: Value, at: Token): bigint {
    const a = this.integer(left, at);
    const b = this.integer(right, at);
    try {
      if (op === 'add') return a + b;
      if (op === 'subtract') return a - b;
      if (op === 'multiply') return a * b;
    } catch (err) {
      if (err instanceof RangeError && !overflowed(err)) throw new UsagiError('수가 너무 커져 버렸어!', at);
      throw err;
    }
    if (b === 0n) throw new UsagiError('0으로 나누라는 거야!? 0으로는 나눌 수 없어', at);
    return op === 'divide' ? a / b : a % b;
  }

  private compare(op: Keyword, left: Value, right: Value, at: Token): boolean {
    if (op === 'equal') return this.same(left, right);
    const a = this.integer(left, at);
    const b = this.integer(right, at);
    return op === 'less' ? a < b : a > b;
  }

  private same(a: Value, b: Value): boolean {
    for (;;) {
      if (typeof a === 'bigint' || typeof b === 'bigint') return a === b;
      if (a.kind === 'builtin' && b.kind === 'builtin') {
        const { bound } = b;
        return a.name === b.name && a.bound.length === bound.length && a.bound.every((value, k) => this.same(value, bound[k]));
      }
      if (this.isFunc(a) || this.isFunc(b)) return a === b;
      if (this.isAtom(a) || this.isAtom(b)) return this.isAtom(a) && this.isAtom(b) && a.index === b.index;
      if (this.isDict(a) || this.isDict(b)) return this.isDict(a) && this.isDict(b) && this.sameDict(a, b);
      if (a.kind === 'empty' || b.kind === 'empty') return a.kind === b.kind;
      if (!this.same(a.head, b.head)) return false;
      a = a.tail;
      b = b.tail;
    }
  }

  private sameDict(a: Dict, b: Dict): boolean {
    if (count(a.root) !== count(b.root)) return false;
    const right = pairs(b.root);
    return pairs(a.root).every(([key, value], k) => this.same(key, right[k][0]) && this.same(value, right[k][1]));
  }

  private text(value: Value, at: Token): string {
    return this.items(value, at).map((item) => this.char(item, at)).join('');
  }

  private char(value: Value, at: Token): string {
    const code = this.integer(value, at);
    if (code < 0n || code > 0x10ffffn) throw new UsagiError(`${code}번 문자는 없대!`, at);
    return String.fromCodePoint(Number(code));
  }

  private unbound(token: Token, slot: number): UsagiError {
    return new UsagiError(`'${token.text}'... 처음 보는 변수래! 글자 수가 ${slot}인 변수는 정의되지 않았어`, token);
  }

  private *import(name: Value, at: Token): Task<Value> {
    if (typeof name === 'bigint') return (yield name < 0n ? this.host(name, at) : this.standard(name, at)) as Value;
    if (!this.isAtom(name)) throw new UsagiError(`'${at.text}'에는 모듈 이름인 아톰이나 모듈 번호가 와야 하는데 ${this.kind(name)} 왔네!`, at);
    const key = `atom:${name.index}`;
    const label = this.words.atomName(name.index);
    const done = this.modules.get(key);
    if (done !== undefined) return done;
    this.circular(key, label, at);
    const file = `${label}.yaha`;
    const source = this.io.load?.(file) ?? null;
    if (source === null) throw new UsagiError(`'${file}' 파일이 없대! ${this.io.missing ?? '실행한 파일과 같은 폴더에 두면 돼'}`, at);
    return (yield this.module(key, label, file, source, at)) as Value;
  }

  private *standard(number: bigint, at: Token): Task<Value> {
    const module = number >= 1n && number <= BigInt(STANDARD.length) ? STANDARD[Number(number) - 1] : undefined;
    if (!module) throw new UsagiError(`${number}번 표준 모듈은 없대! 1번부터 ${STANDARD.length}번까지 골라 쓰면 돼`, at);
    const key = `std:${number}`;
    const done = this.modules.get(key);
    if (done !== undefined) return done;
    this.circular(key, module.file, at);
    return (yield this.module(key, module.file, module.file, module.source, at)) as Value;
  }

  private *host(number: bigint, at: Token): Task<Value> {
    const hosts = this.io.hosts ?? [];
    const module = hostAt(number, hosts);
    if (!module) throw new UsagiError(missingHost(number, hosts.length), at);
    const key = `host:${-number}`;
    const done = this.modules.get(key);
    if (done !== undefined) return done;
    this.circular(key, module.file, at);
    return (yield this.module(key, module.file, module.file, module.source, at)) as Value;
  }

  private circular(key: string, label: string, at: Token): void {
    const start = this.loading.findIndex((entry) => entry.key === key);
    if (start < 0) return;
    const chain = [...this.loading.slice(start).map((entry) => entry.label), label].join(' → ');
    throw new UsagiError(`모듈을 불러오는 순서가 돌고 있대! ${chain} 말이야!`, at);
  }

  private *module(key: string, label: string, file: string, source: string, at: Token): Task<Value> {
    this.loading.push({ key, label });
    if (this.depth === this.frames.length) this.frames.length *= 2;
    this.frames[this.depth++] = at;
    if (this.tracer) this.tracer.enter(file, null, at);
    try {
      const nodes = parse(source, this.words, file);
      const outcome = (yield this.sequence({ nodes, i: 0 }, null, this.hoist(nodes, null, null))) as Outcome;
      const value = outcome.kind === 'return' ? outcome.value : outcome.kind === 'tail' ? ((yield this.call(outcome.fn, outcome.args, outcome.at)) as Value) : 0n;
      if (this.tracer) this.tracer.leave(value);
      this.modules.set(key, value);
      this.depth--;
      return value;
    } finally {
      this.loading.pop();
    }
  }

  private tooDeep(): string {
    return `너무 깊이 들어갔어~ 함수 호출이 ${DEPTH / 10_000}만 단계를 넘게 겹쳤대! 재귀가 끝나는지 먼저 보고, 끝나는 재귀라면 '${this.words.lang.Return}' 바로 뒤에서 부르는 꼬리 호출로 바꾸면 돼`;
  }

  private misplaced(token: Token): UsagiError {
    if (token.word.kind === 'keyword' && token.word.keyword === 'guard') {
      return new UsagiError(`'${token.text}'는 match 분기에서 패턴 다음에만 쓸 수 있대!`, token);
    }
    if (token.word.kind === 'unknown') return new UsagiError(`'${token.text}'... 우사기는 그런 말 안 하잖아!`, token);
    return new UsagiError(`'${token.text}'만 덩그러니 있네...`, token);
  }
}

export function pattern(cur: Cursor, at: Token, slots: number[], lang: Language, whole = '분기가'): Shape {
  const node = cur.nodes[cur.i++];
  if (!node) throw new UsagiError(`패턴이 와야 하는데 ${whole} 끝나 버렸어!`, cur.nodes[cur.nodes.length - 1] ?? at);
  const word = node.kind === 'token' ? node.word : null;
  if (node.kind === 'token' && word) {
    if (word.kind === 'number') return { kind: 'value', value: word.value };
    if (word.kind === 'atom') return { kind: 'value', value: { kind: 'atom', index: word.index } };
    if (word.kind === 'tag') {
      const payload = pattern(cur, at, slots, lang, whole);
      return { kind: 'cons', head: { kind: 'value', value: { kind: 'atom', index: word.index } }, tail: { kind: 'cons', head: payload, tail: { kind: 'value', value: EMPTY } } };
    }
    if (word.kind === 'variable') return { kind: 'bind', slot: claim(node, word.slot, slots) };
    if (word.kind === 'keyword' && word.keyword === 'wildcard') return { kind: 'any' };
    if (word.kind === 'keyword' && word.keyword === 'empty') return { kind: 'value', value: EMPTY };
    if (word.kind === 'keyword' && word.keyword === 'cons') return { kind: 'cons', head: pattern(cur, at, slots, lang, whole), tail: pattern(cur, at, slots, lang, whole) };
    if (word.kind === 'keyword' && word.keyword === 'assignment') {
      const bound = cur.nodes[cur.i];
      if (bound?.kind !== 'token' || bound.word.kind !== 'variable') throw new UsagiError(`패턴 안의 '${node.text}' 다음엔 값 전체를 바인딩할 변수가 와야 한대!`, bound ?? node);
      cur.i++;
      const slot = claim(bound, bound.word.slot, slots);
      return { kind: 'as', slot, shape: pattern(cur, at, slots, lang, whole) };
    }
    if (word.kind === 'keyword' && word.keyword === 'or') {
      const before = slots.length;
      const left = pattern(cur, at, slots, lang, whole);
      const leftSlots = slots.splice(before);
      const right = pattern(cur, at, slots, lang, whole);
      const rightSlots = slots.slice(before);
      if (leftSlots.length !== rightSlots.length || leftSlots.some((slot) => !rightSlots.includes(slot))) {
        throw new UsagiError(`'${node.text}'로 묶은 두 패턴은 같은 변수를 바인딩해야 한대! 한쪽에만 있는 변수는 '${lang.Wildcard}'로 바꾸면 돼`, node);
      }
      return { kind: 'or', left, right };
    }
  }
  const shown = node.kind === 'token' ? `'${node.text}'... ` : '';
  throw new UsagiError(
    `${shown}패턴에는 정수, 아톰, 생성자, '${lang.Empty}', '${lang.Cons} 패턴 패턴', 변수, '${lang.Wildcard}', '${lang.Assignment} 변수 패턴', '${lang.Or} 패턴 패턴'만 쓸 수 있대!`,
    node,
  );
}

function claim(token: Token, slot: number, slots: number[]): number {
  if (slots.includes(slot)) throw new UsagiError(`'${token.text}'와 글자 수가 같은 변수가 이미 있네!`, token);
  slots.push(slot);
  return slot;
}
