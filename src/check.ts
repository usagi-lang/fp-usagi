import { parse, splitArms } from './parser.ts';
import type { FuncDecl, Lambda, Node } from './parser.ts';
import type { Token } from './lexer.ts';
import type { Keyword, Words } from './words.ts';
import { UsagiError, warning } from './error.ts';
import type { Pos } from './error.ts';
import { COMPARISONS, OPERATORS, PRINTS, VALUES, hostAt, missingHost, pattern } from './interpreter.ts';
import type { Cursor, HostModule, Shape } from './interpreter.ts';
import { STANDARD } from './std.ts';

export type Problem = { kind: 'error' | 'warn'; message: string; pos: Pos };
export type CheckOptions = { file?: string; load?(file: string): string | null; locate?(file: string): string; missing?: string; hosts?: HostModule[] };

type Abs =
  | { kind: 'int' | 'atom' | 'dict' | 'any' }
  | { kind: 'list'; items?: Abs[] }
  | { kind: 'fn'; arity?: number };
type Vars = { known: Map<number, Abs>; lenient: boolean };
type Funcs = { table: Map<number, FuncDecl>; parent: Funcs | null };
type Need = 'int' | 'list' | 'dict' | 'fn' | 'fn1' | 'fn2' | 'key' | 'module';

const ANY: Abs = { kind: 'any' };
const INT: Abs = { kind: 'int' };
const LIST: Abs = { kind: 'list' };
const DICT: Abs = { kind: 'dict' };
const FN: Abs = { kind: 'fn' };
const RESYNC = new Set<Keyword>([...PRINTS, 'check', 'assignment', 'return']);
const NEEDS = new Map<Keyword, [number, Need][]>([
  ['add', [[0, 'int'], [1, 'int']]],
  ['subtract', [[0, 'int'], [1, 'int']]],
  ['multiply', [[0, 'int'], [1, 'int']]],
  ['divide', [[0, 'int'], [1, 'int']]],
  ['remainder', [[0, 'int'], [1, 'int']]],
  ['range', [[0, 'int'], [1, 'int']]],
  ['take', [[0, 'int'], [1, 'list']]],
  ['drop', [[0, 'int'], [1, 'list']]],
  ['cons', [[1, 'list']]],
  ['head', [[0, 'list']]],
  ['tail', [[0, 'list']]],
  ['length', [[0, 'list']]],
  ['reverse', [[0, 'list']]],
  ['append', [[0, 'list'], [1, 'list']]],
  ['zip', [[0, 'list'], [1, 'list']]],
  ['split', [[1, 'list']]],
  ['join', [[0, 'list'], [1, 'list']]],
  ['parse', [[0, 'list']]],
  ['crash', [[0, 'list']]],
  ['map', [[0, 'fn1'], [1, 'list']]],
  ['filter', [[0, 'fn1'], [1, 'list']]],
  ['flatMap', [[0, 'fn1'], [1, 'list']]],
  ['any', [[0, 'fn1'], [1, 'list']]],
  ['all', [[0, 'fn1'], [1, 'list']]],
  ['find', [[0, 'fn1'], [1, 'list']]],
  ['fold', [[0, 'fn2'], [2, 'list']]],
  ['sort', [[0, 'fn2'], [1, 'list']]],
  ['pipe', [[1, 'fn1']]],
  ['partial', [[0, 'fn']]],
  ['compose', [[0, 'fn'], [1, 'fn1']]],
  ['flip', [[0, 'fn']]],
  ['put', [[2, 'dict'], [0, 'key']]],
  ['get', [[1, 'dict'], [0, 'key']]],
  ['remove', [[1, 'dict'], [0, 'key']]],
  ['entries', [[0, 'dict']]],
  ['fromEntries', [[0, 'list']]],
  ['import', [[0, 'module']]],
]);

class Lost extends Error {
  loose: boolean;

  constructor(loose = false) {
    super();
    this.loose = loose;
  }
}

const list = (items?: Abs[]): Abs => (items ? { kind: 'list', items } : LIST);
const fn = (arity?: number): Abs => (arity === undefined ? FN : { kind: 'fn', arity });
const arityOf = (abs: Abs) => (abs.kind === 'fn' ? abs.arity : undefined);
const itemsOf = (abs: Abs) => (abs.kind === 'list' ? abs.items : undefined);

function join(a: Abs, b: Abs): Abs {
  if (a.kind !== b.kind) return ANY;
  if (a.kind === 'fn') return arityOf(a) === arityOf(b) ? a : FN;
  if (a.kind === 'list') {
    const x = itemsOf(a);
    const y = itemsOf(b);
    return x && y && x.length === y.length ? list(x.map((item, k) => join(item, y[k]))) : LIST;
  }
  return a;
}

function kindText(abs: Abs): string | null {
  if (abs.kind === 'int') return '정수가';
  if (abs.kind === 'atom') return '아톰이';
  if (abs.kind === 'dict') return '딕셔너리가';
  if (abs.kind === 'fn') return '함수가';
  if (abs.kind === 'list') return '리스트가';
  return null;
}

function covers(shape: Shape): boolean {
  if (shape.kind === 'any' || shape.kind === 'bind') return true;
  if (shape.kind === 'as') return covers(shape.shape);
  if (shape.kind === 'or') return covers(shape.left) || covers(shape.right);
  return false;
}

const standards = new Map<number, Abs>();

export function check(source: string, words: Words, options: CheckOptions = {}): Problem[] {
  const checker = new Checker(words, options);
  checker.file(source, options.file);
  return checker.result();
}

class Checker {
  private words: Words;
  private options: CheckOptions;
  private problems = new Map<string, Problem>();
  private modules = new Map<string, Abs>();
  private warned = new Set<Token>();
  private exit: Abs | null = null;

  constructor(words: Words, options: CheckOptions) {
    this.words = words;
    this.options = options;
  }

  result(): Problem[] {
    return [...this.problems.values()].sort(
      (a, b) => (a.pos.file ?? '').localeCompare(b.pos.file ?? '') || a.pos.line - b.pos.line || a.pos.col - b.pos.col,
    );
  }

  file(source: string, file?: string): Abs {
    let nodes: Node[];
    try {
      nodes = parse(source, this.words, file);
    } catch (err) {
      if (!(err instanceof UsagiError)) throw err;
      this.add('error', err.message, err.pos ?? { line: 1, col: 1 });
      return ANY;
    }
    const outer = this.exit;
    this.exit = null;
    this.sequence(nodes, { known: new Map(), lenient: false }, null, true);
    const value = this.exit ?? ANY;
    this.exit = outer;
    return value;
  }

  private add(kind: Problem['kind'], message: string, pos: Pos): void {
    if (!this.problems.has(message)) this.problems.set(message, { kind, message, pos });
  }

  private error(message: string, at: Pos): void {
    const err = new UsagiError(message, at);
    this.add('error', err.message, err.pos!);
  }

  private warn(message: string, at: Pos): void {
    const found = warning(message, at);
    this.add('warn', found.message, found.pos);
  }

  private lost(message: string, at: Pos): never {
    this.error(message, at);
    throw new Lost();
  }

  private hoist(nodes: Node[], parent: Funcs | null): Funcs | null {
    let scope: Funcs | null = null;
    for (const node of nodes) {
      if (node.kind !== 'func') continue;
      scope ??= { table: new Map(), parent };
      if (scope.table.has(node.index)) {
        this.error(`'${node.name}' 함수가 같은 블록에 두 번 있네! 하나는 이름을 바꾸면 돼`, node);
        continue;
      }
      scope.table.set(node.index, node);
    }
    return scope ?? parent;
  }

  private find(scope: Funcs | null, index: number): FuncDecl | undefined {
    for (let s = scope; s; s = s.parent) {
      const found = s.table.get(index);
      if (found) return found;
    }
    return undefined;
  }

  private copy(vars: Vars): Vars {
    return { known: new Map(vars.known), lenient: vars.lenient };
  }

  private lookup(token: Token, slot: number, vars: Vars): Abs {
    const found = vars.known.get(slot);
    if (found) return found;
    if (!vars.lenient) this.error(`'${token.text}'... 처음 보는 변수래! 글자 수가 ${slot}인 변수는 정의되지 않았어`, token);
    return ANY;
  }

  private sequence(nodes: Node[], vars: Vars, parent: Funcs | null, top = false): void {
    const scope = this.hoist(nodes, parent);
    const entry = this.copy(vars);
    const cur: Cursor = { nodes, i: 0 };
    let resumed = false;
    while (cur.i < nodes.length) {
      const start = cur.i;
      try {
        const returned = this.statement(cur, vars, scope, entry, resumed ? 'branch' : top ? 'top' : 'body');
        resumed = false;
        if (returned) return this.dead(cur, entry, scope, returned);
      } catch (err) {
        if (!(err instanceof Lost)) throw err;
        cur.i = Math.max(cur.i, start + 1);
        this.loose(cur, err.loose ? { known: vars.known, lenient: true } : vars, scope, true);
        resumed = true;
      }
    }
  }

  private dead(cur: Cursor, entry: Vars, scope: Funcs | null, returned: Token): void {
    const bare = cur.nodes[cur.i - 1] === returned;
    let told = false;
    for (; cur.i < cur.nodes.length; cur.i++) {
      const node = cur.nodes[cur.i];
      if (node.kind === 'func') {
        this.func(node, entry, entry, scope);
        continue;
      }
      if (told) continue;
      told = true;
      const { Return } = this.words.lang;
      this.warn(
        bare && node.line > returned.line
          ? `'${Return}' 다음 줄은 반환값이 아니라서 실행되지 않아. 반환할 값은 '${Return}'와 같은 줄에 쓰면 돼`
          : `'${Return}'로 반환한 다음이라 이 코드는 실행되지 않아. 지우거나 '${Return}' 앞으로 옮기면 돼`,
        node,
      );
    }
  }

  private loose(cur: Cursor, vars: Vars, scope: Funcs | null, resync: boolean): void {
    for (; cur.i < cur.nodes.length; cur.i++) {
      const node = cur.nodes[cur.i];
      if (node.kind === 'func') this.func(node, vars, vars, scope);
      else if (node.kind === 'lambda') this.lambda(node, vars, scope);
      else if (node.kind === 'block') this.lenient(node.body, vars, scope);
      else if (resync && node.word.kind === 'keyword' && RESYNC.has(node.word.keyword)) return;
      else this.name(node, vars, scope);
    }
  }

  private lenient(nodes: Node[], vars: Vars, parent: Funcs | null): void {
    const inner = { known: new Map(vars.known), lenient: true };
    this.loose({ nodes, i: 0 }, inner, this.hoist(nodes, parent), false);
  }

  private name(token: Token, vars: Vars, scope: Funcs | null): void {
    const word = token.word;
    if (word.kind === 'unknown') this.error(`'${token.text}'... 우사기는 그런 말 안 하잖아!`, token);
    else if ((word.kind === 'funcCall' || word.kind === 'funcRef') && !this.find(scope, word.index)) this.error(`'${token.text}'... 그런 함수는 없대!`, token);
    else if (word.kind === 'variable' || word.kind === 'varCall') this.lookup(token, word.slot, vars);
  }

  private func(node: FuncDecl, vars: Vars, entry: Vars, scope: Funcs | null): void {
    const known = new Map(vars.known);
    for (const [slot, abs] of known) {
      const before = entry.known.get(slot);
      if (before) known.set(slot, join(before, abs));
    }
    for (const slot of node.params) known.set(slot, ANY);
    this.sequence(node.body, { known, lenient: vars.lenient }, scope);
  }

  private lambda(node: Lambda, vars: Vars, scope: Funcs | null): void {
    const known = new Map(vars.known);
    for (const slot of node.params) known.set(slot, ANY);
    this.sequence(node.body, { known, lenient: vars.lenient }, scope);
  }

  private statement(cur: Cursor, vars: Vars, scope: Funcs | null, entry: Vars, place: 'top' | 'body' | 'branch'): Token | null {
    const node = cur.nodes[cur.i++];
    if (node.kind === 'func') {
      this.func(node, vars, entry, scope);
      return null;
    }
    if (node.kind === 'block') {
      this.sequence(node.body, this.copy(vars), scope);
      return null;
    }
    if (node.kind === 'lambda') {
      this.error('익명 함수만 덩그러니 있네... 변수에 바인딩하거나 인자로 넘기면 돼', node);
      this.lambda(node, vars, scope);
      return null;
    }
    const word = node.word;
    if (word.kind === 'funcCall' || word.kind === 'varCall' || word.kind === 'tag') {
      this.unused(node);
      cur.i--;
      this.expr(cur, vars, scope);
      return null;
    }
    if (word.kind !== 'keyword') this.misplaced(node);
    const keyword = word.keyword;
    if (PRINTS.has(keyword)) {
      const value = this.expr(cur, vars, scope);
      if (keyword === 'charPrint') this.need(node, 'int', value);
      if (keyword === 'textPrint' || keyword === 'linePrint') this.need(node, 'list', value);
    } else if (keyword === 'check') {
      this.expr(cur, vars, scope);
      this.expr(cur, vars, scope);
    } else if (keyword === 'assignment') {
      const shape = this.shape(cur, node, [], '코드가');
      let value = ANY;
      try {
        value = this.expr(cur, vars, scope);
      } finally {
        this.bind(shape, value, vars, place === 'branch');
      }
    } else if (keyword === 'match') {
      cur.i--;
      this.expr(cur, vars, scope);
    } else if (COMPARISONS.has(keyword)) {
      this.test(node, cur, vars, scope);
      const next = cur.nodes[cur.i];
      if (!next) this.lost('조건문 다음에 할 일이 없네! 실행할 문이나 블록을 써 보자', node);
      if (next.kind === 'block') {
        cur.i++;
        this.sequence(next.body, this.copy(vars), scope);
      } else {
        this.statement(cur, vars, scope, entry, 'branch');
      }
    } else if (keyword === 'return') {
      const next = cur.nodes[cur.i];
      const bare = !(this.startsExpr(next) && next!.line === node.line);
      if (!bare) {
        const value = this.expr(cur, vars, scope);
        if (place === 'top' && this.exit === null) this.exit = value;
      }
      if (place !== 'branch') return node;
    } else if (keyword !== 'empty' && keyword !== 'dict' && OPERATORS.has(keyword)) {
      this.unused(node);
      cur.i--;
      this.expr(cur, vars, scope);
    } else {
      this.misplaced(node);
    }
    return null;
  }

  private misplaced(token: Token): never {
    if (token.word.kind === 'keyword' && token.word.keyword === 'guard') this.lost(`'${token.text}'는 match 분기에서 패턴 다음에만 쓸 수 있대!`, token);
    if (token.word.kind === 'unknown') this.lost(`'${token.text}'... 우사기는 그런 말 안 하잖아!`, token);
    this.lost(`'${token.text}'만 덩그러니 있네...`, token);
  }

  private shape(cur: Cursor, at: Token, slots: number[], whole?: string): Shape {
    try {
      return pattern(cur, at, slots, this.words.lang, whole);
    } catch (err) {
      if (!(err instanceof UsagiError)) throw err;
      this.add('error', err.message, err.pos ?? at);
      throw new Lost(true);
    }
  }

  private bind(shape: Shape, value: Abs, vars: Vars, maybe: boolean): void {
    const set = (slot: number, abs: Abs) => {
      const old = vars.known.get(slot);
      vars.known.set(slot, maybe && old ? join(old, abs) : abs);
    };
    const walk = (part: Shape, abs: Abs): void => {
      if (part.kind === 'bind') return set(part.slot, abs);
      if (part.kind === 'as') {
        set(part.slot, abs);
        return walk(part.shape, abs);
      }
      if (part.kind === 'cons') {
        const items = itemsOf(abs);
        walk(part.head, items?.length ? items[0] : ANY);
        walk(part.tail, items?.length ? list(items.slice(1)) : ANY);
        return;
      }
      if (part.kind === 'or') {
        walk(part.left, ANY);
        walk(part.right, ANY);
      }
    };
    walk(shape, value);
  }

  private test(first: Token, cur: Cursor, vars: Vars, scope: Funcs | null): void {
    const ops = [(first.word as { keyword: Keyword }).keyword];
    for (; this.comparisonAt(cur.nodes, cur.i); cur.i++) ops.push(((cur.nodes[cur.i] as Token).word as { keyword: Keyword }).keyword);
    const left = this.expr(cur, vars, scope);
    const right = this.expr(cur, vars, scope);
    if (ops[0] !== 'equal') {
      this.need(first, 'int', left);
      this.need(first, 'int', right);
    }
  }

  private comparisonAt(nodes: Node[], i: number): boolean {
    const node = nodes[i];
    return node?.kind === 'token' && node.word.kind === 'keyword' && COMPARISONS.has(node.word.keyword);
  }

  private startsExpr(node: Node | undefined): boolean {
    if (!node) return false;
    if (node.kind === 'lambda') return true;
    if (node.kind !== 'token') return false;
    const word = node.word;
    if (word.kind === 'keyword') return OPERATORS.has(word.keyword) || COMPARISONS.has(word.keyword) || word.keyword === 'reference' || word.keyword === 'match';
    return word.kind !== 'unknown' && word.kind !== 'funcDecl' && word.kind !== 'funcEnd';
  }

  private unused(token: Token): void {
    const word = token.word;
    const pure = word.kind === 'tag' || (word.kind === 'keyword' && VALUES.has(word.keyword));
    if (!pure) return;
    const { Return, Print } = this.words.lang;
    this.warn(`결과를 아무도 안 쓰는 것 같아. '${token.text}' 말이야! 반환하려면 앞에 '${Return}'를, 출력하려면 '${Print}'를 붙이면 돼`, token);
  }

  private reaches(at: Token, next: Node | undefined): void {
    if (next?.kind !== 'token' || next.line === at.line || next.col !== next.indent || next.indent > at.indent) return;
    if (this.warned.has(at)) return;
    this.warned.add(at);
    this.warn(`'${at.text}'가 ${next.line}줄의 '${next.text}'까지 인자로 가져간 것 같아. 인자를 빠뜨린 게 아니라면 ${next.line}줄을 더 들여 쓰면 돼`, at);
  }

  private args(at: Token, arity: number, cur: Cursor, vars: Vars, scope: Funcs | null): void {
    for (let k = 0; k < arity; k++) {
      const next = cur.nodes[cur.i];
      if (!next || (next.kind === 'token' && next.word.kind === 'keyword' && !this.startsExpr(next))) {
        this.lost(`'${at.text}'에 넘길 인자가 모자라! 매개변수는 ${arity}개인데 인자는 ${k}개야. 마저 넘겨 보자`, at);
      }
      this.reaches(at, next);
      this.expr(cur, vars, scope);
    }
  }

  private expr(cur: Cursor, vars: Vars, scope: Funcs | null): Abs {
    const node = cur.nodes[cur.i];
    if (!node) this.lost('값이 와야 하는데 코드가 끝나 버렸어!', cur.nodes[cur.nodes.length - 1]);
    if (node.kind === 'lambda') {
      cur.i++;
      this.lambda(node, vars, scope);
      return fn(node.params.length);
    }
    if (node.kind !== 'token') this.lost('여기엔 값이 와야 한대!', node);
    cur.i++;
    const word = node.word;
    switch (word.kind) {
      case 'number':
        return INT;
      case 'atom':
        return { kind: 'atom' };
      case 'variable':
        return this.lookup(node, word.slot, vars);
      case 'funcRef': {
        const found = this.find(scope, word.index);
        if (!found) this.error(`'${node.text}'... 그런 함수는 없대!`, node);
        return fn(found?.params.length);
      }
      case 'tag':
        return list([{ kind: 'atom' }, this.expr(cur, vars, scope)]);
      case 'funcCall': {
        const found = this.find(scope, word.index);
        if (!found) this.lost(`'${node.text}'... 그런 함수는 없대!`, node);
        this.args(node, found.params.length, cur, vars, scope);
        return ANY;
      }
      case 'varCall': {
        const value = this.lookup(node, word.slot, vars);
        if (value.kind !== 'fn' && value.kind !== 'any') this.lost(`'${node.text}'... 함수가 아니라서 호출할 수 없대!`, node);
        const arity = arityOf(value);
        if (arity === undefined) throw new Lost();
        this.args(node, arity, cur, vars, scope);
        return ANY;
      }
      case 'keyword':
        return this.keyword(node, word.keyword, cur, vars, scope);
      case 'unknown':
        this.lost(`'${node.text}'... 우사기는 그런 말 안 하잖아!`, node);
    }
    this.lost(`'${node.text}'... 여기엔 값이 와야 한대!`, node);
  }

  private keyword(node: Token, keyword: Keyword, cur: Cursor, vars: Vars, scope: Funcs | null): Abs {
    if (keyword === 'match') return this.match(node, cur, vars, scope);
    if (keyword === 'guard') this.misplaced(node);
    if (COMPARISONS.has(keyword)) {
      this.test(node, cur, vars, scope);
      return join(this.expr(cur, vars, scope), this.expr(cur, vars, scope));
    }
    if (keyword === 'reference') return this.reference(node, cur);
    const arity = OPERATORS.get(keyword);
    if (arity === undefined) this.lost(`'${node.text}'... 여기엔 값이 와야 한대!`, node);
    const target = keyword === 'import' ? cur.nodes[cur.i] : undefined;
    const args: Abs[] = [];
    for (let k = 0; k < arity; k++) args.push(this.expr(cur, vars, scope));
    if (!this.needs(node, keyword, args)) return this.loosely(keyword);
    return this.outcome(node, keyword, args, target);
  }

  private needs(at: Token, keyword: Keyword, args: Abs[]): boolean {
    for (const [index, need] of NEEDS.get(keyword) ?? []) if (!this.need(at, need, args[index])) return false;
    if (keyword === 'partial' && arityOf(args[0]) === 0) {
      this.error(`'${at.text}'에 넘긴 함수는 매개변수가 1개 이상이어야 한대!`, at);
      return false;
    }
    const flipped = keyword === 'flip' ? arityOf(args[0]) : undefined;
    if (flipped !== undefined && flipped < 2) {
      this.error(`'${at.text}'에 넘긴 함수는 매개변수가 2개 이상이어야 한대!`, at);
      return false;
    }
    return true;
  }

  private need(at: Token, need: Need, abs: Abs): boolean {
    const shown = kindText(abs);
    if (!shown) return true;
    const fail = (message: string) => {
      this.error(message, at);
      return false;
    };
    if (need === 'int' && abs.kind !== 'int') return fail(`'${at.text}'에는 정수가 와야 하는데 ${shown} 왔네!`);
    if (need === 'list' && abs.kind !== 'list') return fail(`'${at.text}'에는 리스트가 와야 하는데 ${shown} 왔네!`);
    if (need === 'dict' && abs.kind !== 'dict') return fail(`'${at.text}'에는 딕셔너리가 와야 하는데 ${shown} 왔네!`);
    if (need === 'key' && abs.kind === 'fn') return fail(`'${at.text}'... 함수는 딕셔너리 키가 될 수 없대! 키로는 정수, 아톰, 리스트, 딕셔너리를 쓰면 돼`);
    if (need === 'module' && abs.kind !== 'atom' && abs.kind !== 'int') {
      return fail(`'${at.text}'에는 모듈 이름인 아톰이나 모듈 번호가 와야 하는데 ${shown} 왔네!`);
    }
    if (need === 'fn' || need === 'fn1' || need === 'fn2') {
      if (abs.kind !== 'fn') return fail(`'${at.text}'에는 함수가 와야 하는데 ${shown} 왔네!`);
      const want = need === 'fn1' ? 1 : need === 'fn2' ? 2 : undefined;
      const actual = arityOf(abs);
      if (want !== undefined && actual !== undefined && actual !== want) return fail(`'${at.text}'에 넘긴 함수는 매개변수가 ${want}개여야 하는데 ${actual}개네!`);
    }
    return true;
  }

  private loosely(keyword: Keyword): Abs {
    if (['add', 'subtract', 'multiply', 'divide', 'remainder', 'length', 'input', 'any', 'all', 'isInteger', 'isList', 'isAtom', 'isFunction', 'isDict'].includes(keyword)) return INT;
    if (['dict', 'put', 'remove', 'fromEntries'].includes(keyword)) return DICT;
    if (['partial', 'compose', 'flip'].includes(keyword)) return FN;
    if (['head', 'fold', 'pipe', 'crash', 'import', 'peek'].includes(keyword)) return ANY;
    return LIST;
  }

  private outcome(at: Token, keyword: Keyword, args: Abs[], target: Node | undefined): Abs {
    switch (keyword) {
      case 'empty':
        return list([]);
      case 'cons': {
        const items = itemsOf(args[1]);
        return list(items && [args[0], ...items]);
      }
      case 'head':
      case 'tail': {
        const items = itemsOf(args[0]);
        if (items?.length === 0) {
          this.error(`'${at.text}'... 빈 리스트에는 ${keyword === 'head' ? '첫 원소가' : '나머지가'} 없어!`, at);
          return ANY;
        }
        if (keyword === 'head') return items ? items[0] : ANY;
        return list(items?.slice(1));
      }
      case 'reverse': {
        const items = itemsOf(args[0]);
        return list(items && [...items].reverse());
      }
      case 'append': {
        const left = itemsOf(args[0]);
        const right = itemsOf(args[1]);
        return list(left && right && [...left, ...right]);
      }
      case 'peek':
        return args[0];
      case 'partial': {
        const arity = arityOf(args[0]);
        return fn(arity === undefined ? undefined : arity - 1);
      }
      case 'compose':
      case 'flip':
        return fn(arityOf(args[0]));
      case 'import':
        return this.import(at, target);
      default:
        return this.loosely(keyword);
    }
  }

  private import(at: Token, target: Node | undefined): Abs {
    if (target?.kind !== 'token') return ANY;
    const word = target.word;
    if (word.kind === 'number' && word.value < 0n) return this.host(at, word.value);
    if (word.kind === 'number') {
      const module = word.value >= 1n && word.value <= BigInt(STANDARD.length) ? STANDARD[Number(word.value) - 1] : undefined;
      if (!module) {
        this.error(`${word.value}번 표준 모듈은 없대! 1번부터 ${STANDARD.length}번까지 골라 쓰면 돼`, at);
        return ANY;
      }
      const number = Number(word.value);
      let value = standards.get(number);
      if (!value) {
        value = new Checker(this.words, {}).file(module.source, module.file);
        standards.set(number, value);
      }
      return value;
    }
    if (word.kind !== 'atom' || !this.options.load) return ANY;
    const file = `${this.words.atomName(word.index)}.yaha`;
    const known = this.modules.get(file);
    if (known) return known;
    this.modules.set(file, ANY);
    const source = this.options.load(file);
    if (source === null) {
      this.error(`'${file}' 파일이 없대! ${this.options.missing ?? '실행한 파일과 같은 폴더에 두면 돼'}`, at);
      return ANY;
    }
    const value = this.file(source, this.options.locate?.(file) ?? file);
    this.modules.set(file, value);
    return value;
  }

  private host(at: Token, number: bigint): Abs {
    const hosts = this.options.hosts;
    if (!hosts) return ANY;
    const module = hostAt(number, hosts);
    if (!module) {
      this.error(missingHost(number, hosts.length), at);
      return ANY;
    }
    const key = `host:${-number}`;
    const known = this.modules.get(key);
    if (known) return known;
    this.modules.set(key, ANY);
    const value = new Checker(this.words, { hosts }).file(module.source, module.file);
    this.modules.set(key, value);
    return value;
  }

  private reference(at: Token, cur: Cursor): Abs {
    const node = cur.nodes[cur.i];
    if (this.comparisonAt(cur.nodes, cur.i)) {
      while (this.comparisonAt(cur.nodes, cur.i)) cur.i++;
      return fn(2);
    }
    const word = node?.kind === 'token' ? node.word : null;
    if (word?.kind === 'tag') {
      cur.i++;
      return fn(1);
    }
    const arity = word?.kind === 'keyword' ? OPERATORS.get(word.keyword) : undefined;
    if (node?.kind !== 'token' || !arity) {
      const hint = word?.kind === 'number' ? `. 음수라면 '${at.text}${(node as Token).text}'처럼 붙여 쓰면 돼` : '';
      this.lost(`'${at.text}' 다음엔 인자를 받는 키워드나 생성자가 와야 한대${hint}`, node ?? at);
    }
    cur.i++;
    return fn(arity);
  }

  private match(at: Token, cur: Cursor, vars: Vars, scope: Funcs | null): Abs {
    const value = this.expr(cur, vars, scope);
    const block = cur.nodes[cur.i];
    const { BlockStart, BlockEnd } = this.words.lang;
    if (block?.kind !== 'block') this.lost(`'${at.text}' 다음엔 값 하나와 '${BlockStart}' … '${BlockEnd}' 블록이 와야 한대!`, block ?? at);
    cur.i++;
    const arms = splitArms(block);
    if (!arms) {
      const [first] = block.body;
      if (!first) this.error('분기가 하나도 없네! 패턴과 값을 한 줄에 하나씩 써 보자', block);
      else this.error(`분기는 '${BlockStart}' 다음 줄부터 한 줄에 하나씩 써 보자`, first);
      this.lenient(block.body, vars, scope);
      return ANY;
    }
    let result: Abs | null = null;
    let covered = false;
    let told = false;
    for (const arm of arms) {
      if (covered && !told) {
        this.warn('앞 분기가 모든 값에 맞아서 이 분기에는 닿지 않아. 순서를 바꾸거나 지우면 돼', arm[0]);
        told = true;
      }
      const picked = this.arm(at, arm, value, vars, scope);
      if (picked === null) continue;
      result = result ? join(result, picked.value) : picked.value;
      if (picked.covers) covered = true;
    }
    return result ?? ANY;
  }

  private arm(at: Token, nodes: Node[], value: Abs, vars: Vars, scope: Funcs | null): { value: Abs; covers: boolean } | null {
    const cur: Cursor = { nodes, i: 0 };
    const inner = this.copy(vars);
    try {
      const shape = this.shape(cur, at, []);
      this.bind(shape, value, inner, false);
      const guard = nodes[cur.i];
      const guarded = guard?.kind === 'token' && guard.word.kind === 'keyword' && guard.word.keyword === 'guard';
      if (guarded) {
        cur.i++;
        const first = nodes[cur.i];
        if (first?.kind !== 'token' || !this.comparisonAt(nodes, cur.i)) this.lost(`'${guard.text}' 다음엔 비교 연산자와 두 값이 와야 한대!`, guard);
        cur.i++;
        this.test(first, cur, inner, scope);
      }
      if (cur.i >= nodes.length) {
        this.error('분기에 결과가 없네! 패턴 다음에 값을 써 보자', nodes[0]);
        return null;
      }
      const result = this.expr(cur, inner, scope);
      const rest = nodes[cur.i];
      if (rest) this.lost('분기 하나에 값이 더 있네! 분기는 한 줄에 하나씩 써 보자', rest);
      return { value: result, covers: !guarded && covers(shape) };
    } catch (err) {
      if (!(err instanceof Lost)) throw err;
      this.loose(cur, err.loose ? { known: inner.known, lenient: true } : inner, scope, false);
      return null;
    }
  }
}
