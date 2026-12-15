import { Session } from './interpreter.ts';
import type { Env, Func, IO, List, Note, Tracer, Value } from './interpreter.ts';
import type { Token } from './lexer.ts';
import type { Node } from './parser.ts';
import { UsagiError } from './error.ts';
import type { Pos, Step } from './error.ts';
import { count, pairs } from './dict.ts';
import { LANGUAGE } from './language.ts';
import { STANDARD } from './std.ts';
import { Words } from './words.ts';

export const LIMIT = 100_000;
export const STATEMENT = 0;
export const ARM = 1;
export const RETURN = 2;
export const ERROR = 3;
export const END = 4;
export const CUT = 5;

export type Entry = { step: number; kind: 'out' | 'warn' | 'peek'; text: string; pos?: Pos };
export type Failure = { message: string; pos?: Pos; trace: Step[] };
export type Timeline = {
  count: number;
  kinds: Uint8Array;
  lines: Int32Array;
  cols: Int32Array;
  files: Int16Array;
  depths: Int32Array;
  names: string[];
  log: Entry[];
  failure?: Failure;
};
export type Variable = { name: string; value: string; text?: string; changed: boolean };
export type Call = { name: string; args: string; module?: boolean; word?: string; place?: Pos; file?: string };
export type View = {
  step: number;
  word?: string;
  arm?: number;
  from?: string;
  note: string;
  variables: Variable[];
  calls: Call[];
  hidden: number;
};

type Frame = { name: string; args: Value[] | null; at: Token | undefined; next: Frame | null; shown: boolean };
type Extra = Note | { kind: 'arm'; index: number; outer: Env } | { kind: 'value'; value: Value; from?: string } | { kind: 'tail'; name: string };

const STANDARD_FILES = new Set(STANDARD.map((module) => module.file));
const standard = (node: { file?: string } | undefined) => node?.file !== undefined && STANDARD_FILES.has(node.file);
const words = new Words(LANGUAGE);
const DOCS = new Map(STANDARD.map((module) => [module.file, module.functions.map((doc) => doc.split(' `')[0])]));
const LABELS = new WeakMap<Func, string>();
const named = (fn: Func) => LABELS.get(fn) ?? (fn.kind === 'closure' && fn.name === LANGUAGE.FunctionStart ? '익명 함수' : fn.name);

function label(file: string, value: Value): void {
  const docs = DOCS.get(file);
  if (!docs || typeof value !== 'object' || value.kind !== 'cons') return;
  let i = 0;
  for (let list: List = value; list.kind === 'cons' && i < docs.length; list = list.tail, i++) {
    const fn = list.head;
    if (typeof fn === 'object' && fn.kind === 'closure') LABELS.set(fn, docs[i]);
  }
}
const variable = (slot: number) => '우' + '라'.repeat(slot - 1);
const FRAMES = 30;

class Cut extends Error {}

class Recorder implements Tracer {
  count = 0;
  readonly kinds: Uint8Array;
  readonly lines: Int32Array;
  readonly cols: Int32Array;
  readonly files: Int16Array;
  readonly depths: Int32Array;
  readonly names = [''];
  readonly nodes: (Node | undefined)[] = [];
  readonly envs: Env[] = [];
  readonly frames: (Frame | null)[] = [];
  readonly extras: (Extra | undefined)[] = [];
  private readonly limit: number;
  private readonly indexes = new Map<string, number>();
  private frame: Frame | null = null;
  private depth = 0;
  private current = [-1];
  private last: Env[] = [null];

  constructor(limit: number) {
    this.limit = limit;
    this.kinds = new Uint8Array(limit + 1);
    this.lines = new Int32Array(limit + 1);
    this.cols = new Int32Array(limit + 1);
    this.files = new Int16Array(limit + 1);
    this.depths = new Int32Array(limit + 1);
  }

  statement(at: Token, env: Env): void {
    if (standard(at)) return;
    this.current[this.depth] = this.push(STATEMENT, at, env);
    this.last[this.depth] = env;
  }

  arm(at: Node, env: Env, outer: Env, index: number): void {
    if (standard(at)) return;
    this.extras[this.push(ARM, at, env)] = { kind: 'arm', index, outer };
    this.last[this.depth] = env;
  }

  effect(at: Token, note: Note): void {
    const k = this.current[this.depth];
    if (k >= 0 && this.nodes[k] === at) this.extras[k] = note;
  }

  enter(fn: Func | string, args: Value[] | null, at: Token | undefined): void {
    const d = ++this.depth;
    const shown = typeof fn === 'string' || fn.kind === 'closure';
    this.frame = { name: typeof fn === 'string' ? fn : shown ? named(fn) : '', args, at, next: this.frame, shown };
    this.current[d] = -1;
    this.last[d] = null;
  }

  tail(fn: Func, args: Value[]): void {
    if (fn.kind !== 'closure') return;
    const frame = this.frame!;
    const name = named(fn);
    const k = this.current[this.depth];
    if (k >= 0 && this.extras[k] === undefined) this.extras[k] = { kind: 'tail', name };
    this.frame = { name, args, at: frame.at, next: frame.next, shown: true };
  }

  leave(value: Value): void {
    const k = this.current[this.depth];
    if (k >= 0 && this.extras[k] === undefined) {
      const node = this.nodes[k];
      if (node?.kind === 'token' && node.word.kind === 'keyword' && node.word.keyword === 'return') this.extras[k] = { kind: 'value', value };
    }
    const done = this.frame!;
    this.frame = done.next;
    this.depth--;
    if (done.args === null) label(done.name, value);
    if (done.shown && done.at && !standard(done.at)) this.extras[this.push(RETURN, done.at, this.last[this.depth])] = { kind: 'value', value, from: done.name };
  }

  finish(env: Env): void {
    this.end(END, undefined, env);
  }

  cut(): void {
    this.end(CUT, undefined, this.last[this.depth]);
  }

  fail(err: unknown): Failure {
    if (!(err instanceof UsagiError)) {
      this.end(ERROR, undefined, this.last[this.depth]);
      return { message: err instanceof Error ? err.message : String(err), trace: [] };
    }
    const trace = err.trace;
    const pos = err.pos && !standard(err.pos) ? err.pos : trace.find((step): step is Extract<Step, { pos: Pos }> => step.kind !== 'gap' && !standard(step.pos))?.pos;
    this.end(ERROR, pos, this.last[this.depth]);
    return { message: err.message, pos: err.pos, trace };
  }

  private push(kind: number, at: { line: number; col: number; file?: string } | undefined, env: Env): number {
    if (this.count >= this.limit) throw new Cut();
    return this.end(kind, at, env);
  }

  private end(kind: number, at: { line: number; col: number; file?: string } | undefined, env: Env): number {
    const k = this.count++;
    this.kinds[k] = kind;
    this.lines[k] = at ? at.line : 0;
    this.cols[k] = at ? at.col : 0;
    this.files[k] = at ? this.file(at.file) : -1;
    this.depths[k] = this.depth;
    this.nodes[k] = at && 'kind' in at ? (at as Node) : undefined;
    this.envs[k] = env;
    this.frames[k] = this.frame;
    this.extras[k] = undefined;
    return k;
  }

  private file(name: string | undefined): number {
    if (name === undefined) return 0;
    let index = this.indexes.get(name);
    if (index === undefined) {
      index = this.names.length;
      this.names.push(name);
      this.indexes.set(name, index);
    }
    return index;
  }
}

export class Recording {
  readonly log: Entry[];
  readonly failure: Failure | undefined;
  private readonly recorder: Recorder;

  constructor(recorder: Recorder, log: Entry[], failure: Failure | undefined) {
    this.recorder = recorder;
    this.log = log;
    this.failure = failure;
  }

  get count(): number {
    return this.recorder.count;
  }

  timeline(): Timeline {
    const r = this.recorder;
    const n = r.count;
    return {
      count: n,
      kinds: r.kinds.slice(0, n),
      lines: r.lines.slice(0, n),
      cols: r.cols.slice(0, n),
      files: r.files.slice(0, n),
      depths: r.depths.slice(0, n),
      names: [...r.names],
      log: this.log,
      failure: this.failure,
    };
  }

  view(step: number): View {
    const r = this.recorder;
    const k = Math.max(0, Math.min(step, r.count - 1));
    const node = r.nodes[k];
    const extra = r.extras[k];
    const env = r.envs[k];
    const depth = r.depths[k];
    let j = k - 1;
    while (j >= 0 && r.depths[j] > depth) j--;
    const view: View = { step: k, note: note(extra, env), variables: variables(env, j >= 0 ? r.envs[j] : null), calls: [], hidden: 0 };
    if (node?.kind === 'token') view.word = node.text;
    if (extra?.kind === 'arm') view.arm = extra.index + 1;
    if (extra?.kind === 'value' && r.kinds[k] === RETURN) view.from = extra.from;
    for (let frame = r.frames[k]; frame; frame = frame.next) {
      if (!frame.shown) continue;
      if (view.calls.length < FRAMES) view.calls.push(call(frame));
      else view.hidden++;
    }
    return view;
  }
}

function call(frame: Frame): Call {
  const found: Call = { name: frame.name, args: frame.args ? frame.args.map((arg) => preview(arg, 24)).join(' ') : '' };
  if (!frame.args) found.module = true;
  const at = frame.at;
  if (at) {
    found.word = at.text;
    if (standard(at)) found.file = at.file;
    else found.place = at.file ? { line: at.line, col: at.col, file: at.file } : { line: at.line, col: at.col };
  }
  return found;
}

function note(extra: Extra | undefined, env: Env): string {
  if (!extra) return '';
  switch (extra.kind) {
    case 'print':
      return `출력 ${extra.keyword === 'print' ? preview(extra.value, 40) : quoted(extra.value, 40) ?? preview(extra.value, 40)}`;
    case 'bind':
      return bindings(extra.after, extra.before);
    case 'test':
      return extra.holds ? '참' : '거짓';
    case 'check':
      return '같음';
    case 'value':
      return `→ ${preview(extra.value, 40)}`;
    case 'tail':
      return `꼬리 호출 → ${extra.name}`;
    case 'arm': {
      const bound = bindings(env, extra.outer);
      return bound ? `맞음 · ${bound}` : '맞음';
    }
  }
}

function bindings(after: Env, before: Env): string {
  const found: string[] = [];
  for (let e = after; e && e !== before; e = e.next) found.push(`${variable(e.slot)} = ${preview(e.value, 24)}`);
  return found.reverse().join(', ');
}

function variables(env: Env, previous: Env): Variable[] {
  const seen = new Map<number, Value>();
  for (let e = env; e; e = e.next) if (!seen.has(e.slot)) seen.set(e.slot, e.value);
  const before = new Map<number, Value>();
  for (let e = previous; e; e = e.next) if (!before.has(e.slot)) before.set(e.slot, e.value);
  return [...seen.entries()]
    .sort(([a], [b]) => a - b)
    .map(([slot, value]) => {
      const found: Variable = { name: variable(slot), value: preview(value, 120), changed: before.get(slot) !== value };
      const text = quoted(value, 60);
      if (text !== undefined) found.text = text;
      return found;
    });
}

function isList(value: Value): value is List {
  return typeof value === 'object' && (value.kind === 'cons' || value.kind === 'empty');
}

function length(value: List): number {
  let n = 0;
  for (let list = value; list.kind === 'cons'; list = list.tail) n++;
  return n;
}

export function quoted(value: Value, room: number): string | undefined {
  if (!isList(value) || value.kind === 'empty') return undefined;
  let text = '';
  let list: List = value;
  for (; list.kind === 'cons' && text.length < room; list = list.tail) {
    const code = list.head;
    if (typeof code !== 'bigint' || code > 0x10ffffn || (code < 32n && code !== 10n && code !== 9n) || (code >= 0xd800n && code <= 0xdfffn)) return undefined;
    text += code === 10n ? '\\n' : code === 9n ? '\\t' : String.fromCodePoint(Number(code));
  }
  return `"${text}${list.kind === 'cons' ? '…' : ''}"`;
}

export function preview(value: Value, room: number): string {
  const out = { text: '', room };
  write(value, out, 0);
  return out.text;
}

type Out = { text: string; room: number };

function write(value: Value, out: Out, depth: number): void {
  if (typeof value === 'bigint') {
    out.text += value.toString();
    return;
  }
  switch (value.kind) {
    case 'atom':
      out.text += words.atomName(value.index);
      return;
    case 'closure':
    case 'builtin':
    case 'composed':
    case 'flipped':
      out.text += named(value);
      return;
    case 'empty':
      out.text += '[]';
      return;
    case 'cons': {
      if (depth >= 3) {
        out.text += '[…]';
        return;
      }
      out.text += '[';
      let shown = 0;
      let list: List = value;
      for (; list.kind === 'cons'; list = list.tail, shown++) {
        if (out.text.length >= out.room) break;
        if (shown) out.text += ', ';
        write(list.head, out, depth + 1);
      }
      if (list.kind === 'cons') out.text += `${shown ? ', ' : ''}… ${length(list)}개 더`;
      out.text += ']';
      return;
    }
    case 'dict': {
      if (depth >= 3) {
        out.text += '{…}';
        return;
      }
      const total = count(value.root);
      out.text += '{';
      let shown = 0;
      for (const [key, item] of pairs(value.root, 20)) {
        if (out.text.length >= out.room) break;
        if (shown++) out.text += ', ';
        write(key, out, depth + 1);
        out.text += ': ';
        write(item, out, depth + 1);
      }
      if (shown < total) out.text += `${shown ? ', ' : ''}… ${total - shown}개 더`;
      out.text += '}';
    }
  }
}

export function record(source: string, io: IO, limit = LIMIT): Recording {
  const recorder = new Recorder(limit);
  const log: Entry[] = [];
  const add = (kind: Entry['kind'], text: string, pos?: Pos) => {
    const last = log[log.length - 1];
    if (kind === 'out' && last?.kind === 'out' && last.step === recorder.count) last.text += text;
    else log.push(pos ? { step: recorder.count, kind, text, pos } : { step: recorder.count, kind, text });
  };
  const traced: IO = {
    ...io,
    write: (text) => {
      io.write(text);
      add('out', text);
    },
    warn: (warning) => {
      io.warn?.(warning);
      add('warn', warning.message, warning.pos);
    },
    peek: (peek) => {
      io.peek?.(peek);
      add('peek', peek.text, peek.pos);
    },
  };
  let failure: Failure | undefined;
  try {
    new Session(traced, recorder).run(source);
  } catch (err) {
    if (err instanceof Cut) recorder.cut();
    else failure = recorder.fail(err);
  }
  return new Recording(recorder, log, failure);
}
