import { LANGUAGE } from './language.ts';
import { Words } from './words.ts';
import type { Keyword } from './words.ts';
import { parse } from './parser.ts';
import type { Lambda, Node } from './parser.ts';
import type { Token } from './lexer.ts';
import { UsagiError, warning } from './error.ts';
import type { Warning } from './error.ts';

export type IO = {
  write(text: string): void;
  read(): number;
  args?: string[];
  load?(file: string): string | null;
  missing?: string;
  warn?(warning: Warning): void;
};

type Env = { slot: number; value: Value; next: Env } | null;
type Scope = { table: Map<number, Closure>; parent: Scope | null };
export type Closure = { kind: 'closure'; name: string; params: number[]; body: Node[]; env: Env; scope: Scope };
export type Composed = { kind: 'composed'; name: string; first: Func; then: Func };
export type Builtin = { kind: 'builtin'; name: string; ops: Keyword[]; arity: number; bound: Value[]; at: Token; tag?: Atom };
export type Flipped = { kind: 'flipped'; name: string; fn: Func; bound: Value[] };
export type Func = Closure | Composed | Builtin | Flipped;
export type List = { kind: 'cons'; head: Value; tail: List } | { kind: 'empty' };
export type Atom = { kind: 'atom'; index: number };
export type Value = bigint | Func | List | Atom;

type Outcome =
  | { kind: 'done'; env: Env }
  | { kind: 'return'; value: Value }
  | { kind: 'tail'; fn: Func; args: Value[] };

type Cursor = { nodes: Node[]; i: number };
type Shape =
  | { kind: 'any' }
  | { kind: 'bind'; slot: number }
  | { kind: 'value'; value: Value }
  | { kind: 'cons'; head: Shape; tail: Shape };
type Arm = { cur: Cursor; env: Env };

const EMPTY: List = { kind: 'empty' };
const CALLERS = new Set<Keyword>(['map', 'filter', 'fold', 'flatMap', 'any', 'all', 'find', 'sort', 'pipe']);
const COMPARISONS = new Set<Keyword>(['equal', 'less', 'greater']);
const PRINTS = new Set<Keyword>(['print', 'charPrint', 'textPrint', 'linePrint']);
const OPERATORS = new Map<Keyword, number>([
  ['input', 0],
  ['readLine', 0],
  ['readLines', 0],
  ['arguments', 0],
  ['import', 1],
  ['show', 1],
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
]);
const VALUES = new Set<Keyword>([
  'add', 'subtract', 'multiply', 'divide', 'remainder',
  'cons', 'head', 'tail', 'range', 'length', 'reverse', 'append', 'take', 'drop', 'zip', 'split', 'join',
  'partial', 'compose', 'flip', 'isInteger', 'isList', 'isAtom', 'isFunction', 'show', 'parse', 'arguments',
]);

const overflowed = (err: unknown) =>
  (err instanceof RangeError && err.message.includes('call stack')) || (err instanceof Error && err.name === 'InternalError');

export function run(source: string, io: IO): void {
  new Session(io).run(source);
}

export class Session {
  private io: IO;
  private words = new Words(LANGUAGE);
  private env: Env = null;
  private scope: Scope | null = null;
  private warned = new Set<Token>();
  private modules = new Map<number, Value>();
  private loading: number[] = [];

  constructor(io: IO) {
    this.io = io;
  }

  run(source: string): void {
    const nodes = parse(source, this.words);
    try {
      const scope = this.hoist(nodes, this.env, this.scope);
      this.scope = scope;
      const outcome = this.sequence({ nodes, i: 0 }, this.env, scope);
      if (outcome.kind === 'done') this.env = outcome.env;
      if (outcome.kind === 'tail') this.call(outcome.fn, outcome.args);
    } catch (err) {
      throw overflowed(err) ? new UsagiError(this.tooDeep()) : err;
    }
  }

  private hoist(nodes: Node[], env: Env, parent: Scope | null): Scope {
    const scope: Scope = { table: new Map(), parent };
    for (const node of nodes) {
      if (node.kind !== 'func') continue;
      if (scope.table.has(node.index)) throw new UsagiError(`'${node.name}' 함수가 같은 블록에 두 번 있네! 하나는 이름을 바꾸면 돼`, node);
      scope.table.set(node.index, { kind: 'closure', name: node.name, params: node.params, body: node.body, env, scope });
    }
    return scope;
  }

  private block(body: Node[], env: Env, scope: Scope): Outcome {
    return this.sequence({ nodes: body, i: 0 }, env, this.hoist(body, env, scope));
  }

  private sequence(cur: Cursor, env: Env, scope: Scope): Outcome {
    while (cur.i < cur.nodes.length) {
      const node = cur.nodes[cur.i++];
      if (node.kind === 'func') {
        scope.table.get(node.index)!.env = env;
        continue;
      }
      if (node.kind === 'block') {
        const outcome = this.block(node.body, env, scope);
        if (outcome.kind !== 'done') return outcome;
        continue;
      }
      if (node.kind === 'lambda') throw new UsagiError('익명 함수만 덩그러니 있네... 변수에 바인딩하거나 인자로 넘기면 돼', node);
      const word = node.word;
      if (word.kind === 'funcCall' || word.kind === 'varCall' || word.kind === 'tag') {
        this.unused(node);
        cur.i--;
        this.expr(cur, env, scope, true);
        continue;
      }
      if (word.kind !== 'keyword') throw this.misplaced(node);
      const keyword = word.keyword;
      if (keyword === 'print') {
        this.io.write(this.show(this.expr(cur, env, scope, true)) + '\n');
      } else if (keyword === 'charPrint') {
        this.io.write(this.char(this.expr(cur, env, scope, true), node));
      } else if (keyword === 'textPrint') {
        this.io.write(this.text(this.expr(cur, env, scope, true), node));
      } else if (keyword === 'linePrint') {
        this.io.write(this.text(this.expr(cur, env, scope, true), node) + '\n');
      } else if (keyword === 'check') {
        this.check(node, this.expr(cur, env, scope, true), this.expr(cur, env, scope, true));
      } else if (keyword === 'return') {
        return this.returns(node, cur) ? this.tail(cur, env, scope) : { kind: 'return', value: 0n };
      } else if (keyword === 'assignment') {
        const shape = this.shape(cur, node, [], '코드가');
        env = this.destructure(node, shape, this.expr(cur, env, scope, true), env);
      } else if (keyword === 'match') {
        cur.i--;
        this.expr(cur, env, scope, true);
      } else if (COMPARISONS.has(keyword)) {
        const outcome = this.condition(node, cur, env, scope);
        if (outcome) return outcome;
      } else if (this.isStatementOperator(keyword)) {
        this.unused(node);
        cur.i--;
        this.expr(cur, env, scope, true);
      } else {
        throw this.misplaced(node);
      }
    }
    return { kind: 'done', env };
  }

  private condition(first: Token, cur: Cursor, env: Env, scope: Scope): Outcome | null {
    const holds = this.test(first, cur, env, scope, true);
    const next = cur.nodes[cur.i];
    if (!next) throw new UsagiError('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', first);
    if (next.kind === 'block') {
      cur.i++;
      if (!holds) return null;
      const outcome = this.block(next.body, env, scope);
      return outcome.kind === 'done' ? null : outcome;
    }
    if (!holds) this.skip(cur, env, scope);
    return null;
  }

  private test(first: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): boolean {
    const ops = [(first.word as { keyword: Keyword }).keyword];
    for (let next = cur.nodes[cur.i]; next?.kind === 'token' && this.isComparison(next); next = cur.nodes[++cur.i]) {
      ops.push((next.word as { keyword: Keyword }).keyword);
    }
    const left = this.expr(cur, env, scope, live);
    const right = this.expr(cur, env, scope, live);
    return live && ops.some((op) => this.compare(op, left, right, first));
  }

  private skip(cur: Cursor, env: Env, scope: Scope): void {
    const node = cur.nodes[cur.i++];
    if (node.kind === 'block' || node.kind === 'func') return;
    if (node.kind === 'lambda') throw new UsagiError('익명 함수만 덩그러니 있네... 변수에 바인딩하거나 인자로 넘기면 돼', node);
    const word = node.word;
    if (word.kind === 'funcCall' || word.kind === 'varCall' || word.kind === 'tag') {
      this.unused(node);
      cur.i--;
      this.expr(cur, env, scope, false);
      return;
    }
    if (word.kind !== 'keyword') throw this.misplaced(node);
    const keyword = word.keyword;
    if (PRINTS.has(keyword)) {
      this.expr(cur, env, scope, false);
    } else if (keyword === 'check') {
      this.expr(cur, env, scope, false);
      this.expr(cur, env, scope, false);
    } else if (keyword === 'return') {
      if (this.returns(node, cur)) this.expr(cur, env, scope, false);
    } else if (keyword === 'assignment') {
      this.shape(cur, node, [], '코드가');
      this.expr(cur, env, scope, false);
    } else if (keyword === 'match') {
      cur.i--;
      this.expr(cur, env, scope, false);
    } else if (COMPARISONS.has(keyword)) {
      this.test(node, cur, env, scope, false);
      if (!cur.nodes[cur.i]) throw new UsagiError('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', node);
      this.skip(cur, env, scope);
    } else if (this.isStatementOperator(keyword)) {
      this.unused(node);
      cur.i--;
      this.expr(cur, env, scope, false);
    } else {
      throw this.misplaced(node);
    }
  }

  private returns(at: Token, cur: Cursor): boolean {
    const next = cur.nodes[cur.i];
    return this.startsExpr(next) && next!.line === at.line;
  }

  private tail(cur: Cursor, env: Env, scope: Scope): Outcome {
    const node = cur.nodes[cur.i];
    if (node?.kind === 'token') {
      const word = node.word;
      if (word.kind === 'funcCall' || word.kind === 'varCall') {
        cur.i++;
        const fn = this.callee(node, env, scope);
        return { kind: 'tail', fn, args: this.args(fn, node, cur, env, scope, true) };
      }
      if (word.kind === 'keyword' && word.keyword === 'pipe') {
        cur.i++;
        const value = this.expr(cur, env, scope, true);
        return { kind: 'tail', fn: this.function(this.expr(cur, env, scope, true), 1, node), args: [value] };
      }
      if (word.kind === 'keyword' && word.keyword === 'match') {
        cur.i++;
        const arm = this.pick(node, this.expr(cur, env, scope, true), this.arms(node, cur), env, scope);
        const outcome = this.tail(arm.cur, arm.env, scope);
        this.finished(arm.cur);
        return outcome;
      }
      if (word.kind === 'keyword' && COMPARISONS.has(word.keyword)) {
        cur.i++;
        if (this.test(node, cur, env, scope, true)) {
          const outcome = this.tail(cur, env, scope);
          this.expr(cur, env, scope, false);
          return outcome;
        }
        this.expr(cur, env, scope, false);
        return this.tail(cur, env, scope);
      }
    }
    return { kind: 'return', value: this.expr(cur, env, scope, true) };
  }

  private expr(cur: Cursor, env: Env, scope: Scope, live: boolean): Value {
    const node = cur.nodes[cur.i++];
    if (!node) throw new UsagiError('값이 와야 하는데 코드가 끝나 버렸어!', cur.nodes[cur.nodes.length - 1]);
    if (node.kind === 'lambda') return live ? this.lambda(node, env, scope) : 0n;
    if (node.kind !== 'token') throw new UsagiError('여기엔 값이 와야 한대!', node);
    const word = node.word;
    switch (word.kind) {
      case 'number':
        return word.value;
      case 'atom':
        return { kind: 'atom', index: word.index };
      case 'tag': {
        const value = this.expr(cur, env, scope, live);
        return live ? this.build([{ kind: 'atom', index: word.index }, value]) : 0n;
      }
      case 'variable': {
        if (!live) return 0n;
        const value = this.lookup(env, word.slot);
        if (value === undefined) throw this.unbound(node, word.slot);
        return value;
      }
      case 'funcRef':
        return live ? this.find(scope, word.index, node) : 0n;
      case 'funcCall':
      case 'varCall': {
        const fn = this.callee(node, env, scope);
        const args = this.args(fn, node, cur, env, scope, live);
        if (!live) return 0n;
        try {
          return this.call(fn, args);
        } catch (err) {
          throw this.deep(err, node);
        }
      }
      case 'keyword': {
        if (word.keyword === 'reference') {
          const fn = this.reference(node, cur);
          return live ? fn : 0n;
        }
        if (word.keyword === 'match') return this.match(node, cur, env, scope, live);
        if (word.keyword === 'guard') throw this.misplaced(node);
        if (COMPARISONS.has(word.keyword)) return this.choose(node, cur, env, scope, live);
        const arity = OPERATORS.get(word.keyword);
        if (arity === undefined) break;
        const args: Value[] = [];
        for (let k = 0; k < arity; k++) args.push(this.expr(cur, env, scope, live));
        if (!live) return 0n;
        if (!CALLERS.has(word.keyword)) return this.operate(word.keyword, args, node);
        try {
          return this.operate(word.keyword, args, node);
        } catch (err) {
          throw this.deep(err, node);
        }
      }
    }
    if (word.kind === 'unknown') throw new UsagiError(`'${node.text}'... 우사기는 그런 말 안 하잖아!`, node);
    throw new UsagiError(`'${node.text}'... 여기엔 값이 와야 한대!`, node);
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

  private choose(first: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): Value {
    const holds = this.test(first, cur, env, scope, live);
    const yes = this.expr(cur, env, scope, live && holds);
    const no = this.expr(cur, env, scope, live && !holds);
    return holds ? yes : no;
  }

  private match(at: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): Value {
    const value = this.expr(cur, env, scope, live);
    const arms = this.arms(at, cur);
    if (!live) return 0n;
    const arm = this.pick(at, value, arms, env, scope);
    const result = this.expr(arm.cur, arm.env, scope, true);
    this.finished(arm.cur);
    return result;
  }

  private arms(at: Token, cur: Cursor): Node[][] {
    const block = cur.nodes[cur.i];
    const { BlockStart, BlockEnd } = this.words.lang;
    if (block?.kind !== 'block') throw new UsagiError(`'${at.text}' 다음엔 값 하나와 '${BlockStart}' … '${BlockEnd}' 블록이 와야 한대!`, block ?? at);
    cur.i++;
    const [first] = block.body;
    if (!first) throw new UsagiError('분기가 하나도 없네! 패턴과 값을 한 줄에 하나씩 써 보자', block);
    if (first.line === block.line) throw new UsagiError(`분기는 '${BlockStart}' 다음 줄부터 한 줄에 하나씩 써 보자`, first);
    const base = first.kind === 'token' ? first.indent : first.col;
    const arms: Node[][] = [];
    for (const node of block.body) {
      if (!arms.length || (node.kind === 'token' && node.col === node.indent && node.indent <= base)) arms.push([]);
      arms[arms.length - 1].push(node);
    }
    return arms;
  }

  private pick(at: Token, value: Value, arms: Node[][], env: Env, scope: Scope): Arm {
    for (const nodes of arms) {
      const cur = { nodes, i: 0 };
      const shape = this.shape(cur, at, []);
      const bound = this.fits(shape, value, env);
      if (bound === undefined || !this.guard(cur, bound, scope)) continue;
      if (cur.i >= nodes.length) throw new UsagiError('분기에 결과가 없네! 패턴 다음에 값을 써 보자', nodes[0]);
      return { cur, env: bound };
    }
    throw new UsagiError(`맞는 분기가 없네... ${this.show(value)} 말이야! 마지막 분기를 '${this.words.lang.Wildcard}'로 두면 돼`, at);
  }

  private guard(cur: Cursor, env: Env, scope: Scope): boolean {
    const node = cur.nodes[cur.i];
    if (node?.kind !== 'token' || node.word.kind !== 'keyword' || node.word.keyword !== 'guard') return true;
    cur.i++;
    const first = cur.nodes[cur.i];
    if (first?.kind !== 'token' || !this.isComparison(first)) throw new UsagiError(`'${node.text}' 다음엔 비교 연산자와 두 값이 와야 한대!`, node);
    cur.i++;
    return this.test(first, cur, env, scope, true);
  }

  private finished(cur: Cursor): void {
    const rest = cur.nodes[cur.i];
    if (rest) throw new UsagiError('분기 하나에 값이 더 있네! 분기는 한 줄에 하나씩 써 보자', rest);
  }

  private shape(cur: Cursor, at: Token, slots: number[], whole = '분기가'): Shape {
    const node = cur.nodes[cur.i++];
    if (!node) throw new UsagiError(`패턴이 와야 하는데 ${whole} 끝나 버렸어!`, cur.nodes[cur.nodes.length - 1] ?? at);
    const word = node.kind === 'token' ? node.word : null;
    if (node.kind === 'token' && word) {
      if (word.kind === 'number') return { kind: 'value', value: word.value };
      if (word.kind === 'atom') return { kind: 'value', value: { kind: 'atom', index: word.index } };
      if (word.kind === 'tag') {
        const payload = this.shape(cur, at, slots, whole);
        return { kind: 'cons', head: { kind: 'value', value: { kind: 'atom', index: word.index } }, tail: { kind: 'cons', head: payload, tail: { kind: 'value', value: EMPTY } } };
      }
      if (word.kind === 'variable') {
        if (slots.includes(word.slot)) throw new UsagiError(`'${node.text}'와 글자 수가 같은 변수가 이미 있네!`, node);
        slots.push(word.slot);
        return { kind: 'bind', slot: word.slot };
      }
      if (word.kind === 'keyword' && word.keyword === 'wildcard') return { kind: 'any' };
      if (word.kind === 'keyword' && word.keyword === 'empty') return { kind: 'value', value: EMPTY };
      if (word.kind === 'keyword' && word.keyword === 'cons') return { kind: 'cons', head: this.shape(cur, at, slots, whole), tail: this.shape(cur, at, slots, whole) };
    }
    const shown = node.kind === 'token' ? `'${node.text}'... ` : '';
    throw new UsagiError(`${shown}패턴에는 정수, 아톰, 생성자, '${this.words.lang.Empty}', '${this.words.lang.Cons} 패턴 패턴', 변수, '${this.words.lang.Wildcard}'만 쓸 수 있대!`, node);
  }

  private fits(shape: Shape, value: Value, env: Env): Env | undefined {
    if (shape.kind === 'any') return env;
    if (shape.kind === 'bind') return { slot: shape.slot, value, next: env };
    if (shape.kind === 'value') return this.same(shape.value, value) ? env : undefined;
    if (typeof value !== 'object' || value.kind !== 'cons') return undefined;
    const head = this.fits(shape.head, value.head, env);
    return head === undefined ? undefined : this.fits(shape.tail, value.tail, head);
  }

  private destructure(at: Token, shape: Shape, value: Value, env: Env): Env {
    const bound = this.fits(shape, value, env);
    if (bound !== undefined) return bound;
    throw new UsagiError(`패턴에 안 맞는 값이네... ${this.show(value)} 말이야! 어떤 값이 올지 모르면 '${this.words.lang.Match}'로 나눠 보자`, at);
  }

  private check(at: Token, actual: Value, expected: Value): void {
    if (this.same(actual, expected)) return;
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
      case 'import':
        return this.import(args[0], at);
      case 'show':
        return this.string(this.show(args[0]));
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
      case 'map': {
        const fn = this.function(args[0], 1, at);
        return this.build(this.items(args[1], at).map((item) => this.call(fn, [item])));
      }
      case 'filter': {
        const fn = this.function(args[0], 1, at);
        return this.build(this.items(args[1], at).filter((item) => this.holds(fn, item, at)));
      }
      case 'fold': {
        const fn = this.function(args[0], 2, at);
        return this.items(args[2], at).reduce((acc, item) => this.call(fn, [acc, item]), args[1]);
      }
      case 'flatMap': {
        const fn = this.function(args[0], 1, at);
        const items: Value[] = [];
        for (const item of this.items(args[1], at)) {
          for (let list = this.yielded(this.call(fn, [item]), at); list.kind === 'cons'; list = list.tail) items.push(list.head);
        }
        return this.build(items);
      }
      case 'any':
        return this.search(this.function(args[0], 1, at), args[1], true, at) === undefined ? 0n : 1n;
      case 'all':
        return this.search(this.function(args[0], 1, at), args[1], false, at) === undefined ? 1n : 0n;
      case 'find': {
        const found = this.search(this.function(args[0], 1, at), args[1], true, at);
        return found === undefined ? EMPTY : this.build([found]);
      }
      case 'sort': {
        const fn = this.function(args[0], 2, at);
        return this.build(this.sort(this.items(args[1], at), fn, at));
      }
      case 'partial': {
        const fn = this.func(args[0], at);
        if (this.arity(fn) === 0) throw new UsagiError(`'${at.text}'에 넘긴 함수는 매개변수가 1개 이상이어야 한대!`, at);
        return this.partial(fn, args[1]);
      }
      case 'compose':
        return { kind: 'composed', name: at.text, first: this.func(args[0], at), then: this.function(args[1], 1, at) };
      case 'pipe':
        return this.call(this.function(args[1], 1, at), [args[0]]);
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
      default:
        return this.arithmetic(keyword, args[0], args[1], at);
    }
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

  private holds(fn: Func, item: Value, at: Token): boolean {
    return this.integer(this.call(fn, [item]), at) !== 0n;
  }

  private search(fn: Func, value: Value, wanted: boolean, at: Token): Value | undefined {
    for (let list = this.list(value, at); list.kind === 'cons'; list = list.tail) {
      if (this.holds(fn, list.head, at) === wanted) return list.head;
    }
    return undefined;
  }

  private sort(items: Value[], fn: Func, at: Token): Value[] {
    let sorted = items;
    for (let width = 1; width < sorted.length; width *= 2) {
      const merged: Value[] = [];
      for (let start = 0; start < sorted.length; start += 2 * width) {
        const middle = Math.min(start + width, sorted.length);
        const end = Math.min(start + 2 * width, sorted.length);
        let i = start;
        let j = middle;
        while (i < middle && j < end) merged.push(this.before(fn, sorted[j], sorted[i], at) ? sorted[j++] : sorted[i++]);
        while (i < middle) merged.push(sorted[i++]);
        while (j < end) merged.push(sorted[j++]);
      }
      sorted = merged;
    }
    return sorted;
  }

  private before(fn: Func, first: Value, second: Value, at: Token): boolean {
    const result = this.call(fn, [first, second]);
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
    return typeof value === 'object' && (value.kind === 'closure' || value.kind === 'composed' || value.kind === 'builtin' || value.kind === 'flipped');
  }

  private arity(fn: Func): number {
    if (fn.kind === 'composed') return this.arity(fn.first);
    if (fn.kind === 'flipped') return this.arity(fn.fn) - fn.bound.length;
    return fn.kind === 'closure' ? fn.params.length : fn.arity;
  }

  private args(fn: Func, at: Token, cur: Cursor, env: Env, scope: Scope, live: boolean): Value[] {
    const arity = this.arity(fn);
    const values: Value[] = [];
    while (values.length < arity) {
      const next = cur.nodes[cur.i];
      if (this.ends(next)) throw new UsagiError(`'${at.text}'에 넘길 인자가 모자라! 매개변수는 ${arity}개인데 인자는 ${values.length}개야. 마저 넘겨 보자`, at);
      this.reaches(at, next);
      values.push(this.expr(cur, env, scope, live));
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

  private call(fn: Func, args: Value[]): Value {
    for (;;) {
      if (fn.kind === 'builtin') return this.apply(fn, args);
      if (fn.kind === 'composed') {
        args = [this.call(fn.first, args)];
        fn = fn.then;
        continue;
      }
      if (fn.kind === 'flipped') {
        const [first, second, ...rest] = [...fn.bound, ...args];
        args = [second, first, ...rest];
        fn = fn.fn;
        continue;
      }
      let env = fn.env;
      fn.params.forEach((slot, k) => {
        env = { slot, value: args[k], next: env };
      });
      const outcome = this.block(fn.body, env, fn.scope);
      if (outcome.kind !== 'tail') return outcome.kind === 'return' ? outcome.value : 0n;
      fn = outcome.fn;
      args = outcome.args;
    }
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
    return keyword !== 'empty' && OPERATORS.has(keyword);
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
      if (a.kind === 'empty' || b.kind === 'empty') return a.kind === b.kind;
      if (!this.same(a.head, b.head)) return false;
      a = a.tail;
      b = b.tail;
    }
  }

  private text(value: Value, at: Token): string {
    return this.items(value, at).map((item) => this.char(item, at)).join('');
  }

  private char(value: Value, at: Token): string {
    const code = this.integer(value, at);
    if (code < 0n || code > 0x10ffffn) throw new UsagiError(`${code}번 문자는 없대!`, at);
    return String.fromCodePoint(Number(code));
  }

  private show(value: Value): string {
    if (typeof value === 'bigint') return value.toString();
    if (this.isFunc(value)) return value.name;
    if (this.isAtom(value)) return this.words.atomName(value.index);
    const parts: string[] = [];
    for (let list: List = value; list.kind === 'cons'; list = list.tail) parts.push(this.show(list.head));
    return `[${parts.join(', ')}]`;
  }

  private unbound(token: Token, slot: number): UsagiError {
    return new UsagiError(`'${token.text}'... 처음 보는 변수래! 글자 수가 ${slot}인 변수는 정의되지 않았어`, token);
  }

  private import(name: Value, at: Token): Value {
    if (!this.isAtom(name)) throw new UsagiError(`'${at.text}'에는 모듈 이름인 아톰이 와야 하는데 ${this.kind(name)} 왔네!`, at);
    const done = this.modules.get(name.index);
    if (done !== undefined) return done;
    const start = this.loading.indexOf(name.index);
    if (start >= 0) {
      const chain = [...this.loading.slice(start), name.index].map((index) => this.words.atomName(index)).join(' → ');
      throw new UsagiError(`모듈을 불러오는 순서가 돌고 있대! ${chain} 말이야!`, at);
    }
    const file = `${this.words.atomName(name.index)}.yaha`;
    const source = this.io.load?.(file) ?? null;
    if (source === null) throw new UsagiError(`'${file}' 파일이 없대! ${this.io.missing ?? '실행한 파일과 같은 폴더에 두면 돼'}`, at);
    this.loading.push(name.index);
    try {
      const nodes = parse(source, this.words, file);
      const outcome = this.sequence({ nodes, i: 0 }, null, this.hoist(nodes, null, null));
      const value = outcome.kind === 'return' ? outcome.value : outcome.kind === 'tail' ? this.call(outcome.fn, outcome.args) : 0n;
      this.modules.set(name.index, value);
      return value;
    } finally {
      this.loading.pop();
    }
  }

  private tooDeep(): string {
    return `너무 깊이 들어갔어~ 괜찮아, '${this.words.lang.Return}' 바로 뒤에서 부르는 꼬리 호출로 바꾸면 깊이 제한이 없어!`;
  }

  private deep(err: unknown, at: Token): unknown {
    try {
      return overflowed(err) ? new UsagiError(this.tooDeep(), at) : err;
    } catch {
      return err;
    }
  }

  private misplaced(token: Token): UsagiError {
    if (token.word.kind === 'keyword' && token.word.keyword === 'guard') {
      return new UsagiError(`'${token.text}'는 match 분기에서 패턴 다음에만 쓸 수 있대!`, token);
    }
    if (token.word.kind === 'unknown') return new UsagiError(`'${token.text}'... 우사기는 그런 말 안 하잖아!`, token);
    return new UsagiError(`'${token.text}'만 덩그러니 있네...`, token);
  }
}
