export type Pos = { line: number; col: number; file?: string };
export type Warning = { message: string; pos: Pos };
export type Peek = { text: string; pos: Pos };
export type Step = { kind: 'call' | 'import'; pos: Pos; word: string; count: number } | { kind: 'gap'; count: number };

export const place = (pos: Pos) => `(${pos.file ? `${pos.file} ` : ''}${pos.line}줄 ${pos.col}칸)`;
const where = (pos?: Pos) => (pos ? ` ${place(pos)}` : '');
const copy = ({ line, col, file }: Pos): Pos => (file ? { line, col, file } : { line, col });
const same = (a: Pos, b: Pos) => a.line === b.line && a.col === b.col && a.file === b.file;
const INNER = 8;
const OUTER = 2;
const amount = (n: number, unit: string) => (n < 10_000 ? `${n}${unit}` : `${Math.floor(n / 10_000)}만 ${n % 10_000 ? n % 10_000 : ''}${unit}`);

export class UsagiError extends Error {
  pos: Pos | undefined;
  private inner: Step[] = [];
  private outer: Step[] = [];
  private skipped = 0;

  constructor(message: string, pos?: Pos) {
    super(`하아? 하아?${where(pos)} ${message}`);
    this.name = 'UsagiError';
    this.pos = pos ? copy(pos) : undefined;
  }

  get trace(): Step[] {
    return this.skipped ? [...this.inner, { kind: 'gap', count: this.skipped }, ...this.outer] : [...this.inner, ...this.outer];
  }

  through(kind: 'call' | 'import', pos: Pos, word: string): void {
    const last = this.outer[this.outer.length - 1] ?? this.inner[this.inner.length - 1];
    if (last?.kind === kind && same(last.pos, pos)) {
      last.count++;
      return;
    }
    const next = step(kind, pos, word, 1);
    if (this.inner.length < INNER) {
      this.inner.push(next);
      return;
    }
    this.outer.push(next);
    if (this.outer.length > OUTER) {
      this.outer.shift();
      this.skipped++;
    }
  }
}

export function warning(message: string, pos: Pos): Warning {
  return { message: `하아?${where(pos)} ${message}`, pos: copy(pos) };
}

export function noted(text: string, pos: Pos): Peek {
  return { text, pos: copy(pos) };
}

export function step(kind: 'call' | 'import', pos: Pos, word: string, count: number): Step {
  return { kind, pos: copy(pos), word, count };
}

export function told(step: Step): string {
  if (step.kind === 'gap') return `… 가운데 ${amount(step.count, '줄')}은 줄였어`;
  if (step.kind === 'import') return `'${step.word}'에서 불러왔어`;
  return `'${step.word}'에서 ${step.count > 1 ? `${amount(step.count, '번')} ` : ''}불렀어`;
}

export function line(step: Step): string {
  return `  ${step.kind === 'gap' ? '' : `${place(step.pos)} `}${told(step)}`;
}

export function explain(err: UsagiError): string {
  return [err.message, ...err.trace.map(line)].join('\n');
}

export function peeked({ text, pos }: Peek): string {
  return `${place(pos)} ${text}`;
}
