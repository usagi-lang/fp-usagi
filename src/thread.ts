import { readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { Session } from './interpreter.ts';
import type { IO } from './interpreter.ts';
import { UsagiError, explain, peeked } from './error.ts';

export type Options = { interactive: boolean; tty: boolean };
export type Job = { source: string; args?: string[]; dir?: string };
export type Reply =
  | { kind: 'out'; text: string }
  | { kind: 'warn'; message: string }
  | { kind: 'peek'; message: string }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

function stdinReader(): () => number {
  const decoder = new TextDecoder();
  const buffer = Buffer.alloc(4096);
  const pending: number[] = [];
  let eof = false;
  return () => {
    while (pending.length === 0 && !eof) {
      let bytes = 0;
      try {
        bytes = readSync(0, buffer, 0, buffer.length, null);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'EAGAIN') continue;
        if (code !== 'EOF') throw err;
      }
      if (bytes === 0) eof = true;
      const text = eof ? decoder.decode() : decoder.decode(buffer.subarray(0, bytes), { stream: true });
      for (const ch of text) pending.push(ch.codePointAt(0)!);
    }
    return pending.shift() ?? -1;
  };
}

const port = parentPort!;
const { interactive, tty } = workerData as Options;
const reply = (message: Reply) => port.postMessage(message);
const stdin = interactive ? () => -1 : stdinReader();
let pending = '';
let folder = process.cwd();

function load(file: string): string | null {
  try {
    return readFileSync(join(folder, file), 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return null;
    throw err;
  }
}

const flush = () => {
  if (pending) reply({ kind: 'out', text: pending });
  pending = '';
};

const io: IO = {
  write: (text) => {
    pending += text;
    if (tty || pending.length >= 4096) flush();
  },
  read: () => {
    flush();
    return stdin();
  },
  load,
  missing: interactive ? '현재 폴더에 두면 돼' : undefined,
  warn: ({ message }) => {
    flush();
    reply({ kind: 'warn', message });
  },
  peek: (peek) => {
    flush();
    reply({ kind: 'peek', message: peeked(peek) });
  },
};
const session = new Session(io);

port.on('message', ({ source, args = [], dir }: Job) => {
  io.args = args;
  if (dir) folder = dir;
  try {
    session.run(source);
    flush();
    reply({ kind: 'done' });
  } catch (err) {
    flush();
    if (!(err instanceof UsagiError)) throw err;
    reply({ kind: 'error', message: explain(err) });
  }
});
