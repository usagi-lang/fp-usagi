import { run } from '../../src/interpreter.ts';
import type { IO } from '../../src/interpreter.ts';
import { UsagiError } from '../../src/error.ts';
import type { Pos, Step } from '../../src/error.ts';
import { record } from '../../src/trace.ts';
import type { Recording, Timeline, View } from '../../src/trace.ts';

export type Program = { source: string; input: string; modules: [string, string][]; missing: string };
export type Request = ({ kind: 'run' } & Program) | ({ kind: 'record' } & Program) | { kind: 'view'; step: number };
export type Reply =
  | { kind: 'out'; text: string }
  | { kind: 'warn'; message: string; pos: Pos }
  | { kind: 'peek'; text: string; pos: Pos }
  | { kind: 'done'; ms: number }
  | { kind: 'error'; message: string; ms: number; pos?: Pos; trace: Step[] }
  | { kind: 'timeline'; timeline: Timeline; ms: number }
  | { kind: 'view'; view: View };

const OUTPUT_LIMIT = 200_000;

class OutputLimit extends Error {
  constructor() {
    super(`출력이 ${OUTPUT_LIMIT.toLocaleString('ko-KR')}글자를 넘어서 멈췄습니다.`);
  }
}

const reply = (message: Reply, transfer: Transferable[] = []) => postMessage(message, { transfer });

let recording: Recording | null = null;

function prepare({ input, modules, missing }: Program): { io: IO; count(text: string): void } {
  const files = new Map(modules);
  const chars = [...input].map((c) => c.codePointAt(0)!);
  let next = 0;
  let total = 0;
  const count = (text: string) => {
    total += text.length;
    if (total > OUTPUT_LIMIT) throw new OutputLimit();
  };
  return {
    count,
    io: {
      write: count,
      read: () => (next < chars.length ? chars[next++] : -1),
      args: [],
      load: (file) => files.get(file) ?? null,
      missing,
      peek: ({ text }) => count(text),
    },
  };
}

function execute(program: Program): void {
  const { io, count } = prepare(program);
  const started = performance.now();
  let pending = '';
  const flush = () => {
    if (pending) reply({ kind: 'out', text: pending });
    pending = '';
  };
  try {
    run(program.source, {
      ...io,
      write: (text) => {
        count(text);
        pending += text;
        if (pending.length > 2048) flush();
      },
      warn: ({ message, pos }) => {
        flush();
        reply({ kind: 'warn', message, pos });
      },
      peek: ({ text, pos }) => {
        count(text);
        flush();
        reply({ kind: 'peek', text, pos });
      },
    });
    flush();
    reply({ kind: 'done', ms: performance.now() - started });
  } catch (err) {
    flush();
    const message = err instanceof Error && (err instanceof UsagiError || err instanceof OutputLimit) ? err.message : String(err);
    const pos = err instanceof UsagiError ? err.pos : undefined;
    const trace = err instanceof UsagiError ? err.trace : [];
    reply({ kind: 'error', message, ms: performance.now() - started, pos, trace });
  }
}

function capture(program: Program): void {
  const started = performance.now();
  recording = record(program.source, prepare(program).io);
  const timeline = recording.timeline();
  const buffers = [timeline.kinds, timeline.lines, timeline.cols, timeline.files, timeline.depths].map((array) => array.buffer);
  reply({ kind: 'timeline', timeline, ms: performance.now() - started }, buffers);
}

addEventListener('message', (event: MessageEvent<Request>) => {
  const request = event.data;
  if (request.kind === 'run') execute(request);
  else if (request.kind === 'record') capture(request);
  else if (recording) reply({ kind: 'view', view: recording.view(request.step) });
});
