#!/usr/bin/env node
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { check } from './check.ts';
import type { Problem } from './check.ts';
import { encodeNumber, encodeText } from './encode.ts';
import { UsagiError } from './error.ts';
import { format } from './format.ts';
import { LANGUAGE } from './language.ts';
import { Words } from './words.ts';
import type { Job, Options, Reply } from './thread.ts';
import pkg from '../package.json' with { type: 'json' };

const STACK_MB = 256;

const USAGE = `우사기랭 ${pkg.version} — 우라-야하!

사용법:
  ura <파일.yaha> [인자…]  프로그램 실행 (인자는 '야푸푸푸푸'로 받음)
  ura                      REPL (빈 줄: 실행, :exit: 끝, 모듈은 현재 폴더에서 읽음)
  ura num <정수>           정수를 우사기랭 표현식으로 바꿔줌
  ura encode [문자열]      문자열을 출력하는 프로그램을 만들어줌 (문자열이 없으면 표준 입력을 읽음)
  ura fmt <파일·폴더…>     코드 모양을 정리해서 그 자리에 씀 (바뀐 파일을 보여줌)
  ura fmt --check <…>      정리할 파일만 보여주고, 있으면 1로 끝남
  ura fmt                  표준 입력을 정리해서 표준 출력으로 내보냄
  ura check <파일·폴더…>   실행하지 않고 오류와 경고를 찾음 (오류가 있으면 1로 끝남)
  ura check                표준 입력의 코드를 검사함
  ura --version            버전 보기`;

function report(err: unknown): void {
  if (err instanceof UsagiError) {
    console.error(err.message);
    return;
  }
  const code = (err as { code?: string; path?: string }).code;
  if (code === 'ENOENT') {
    console.error(`하아? 하아? '${(err as { path?: string }).path}' 파일을 못 찾았어... 경로를 다시 볼까?`);
    return;
  }
  throw err;
}

function sources(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((entry) => (entry.isDirectory() ? sources(join(path, entry.name)) : extname(entry.name) === '.yaha' ? [join(path, entry.name)] : []));
}

function tidy(args: string[]): number {
  const check = args[0] === '--check';
  const paths = check ? args.slice(1) : args;
  const words = new Words(LANGUAGE);
  if (!paths.length) {
    const input = readFileSync(0, 'utf8');
    const result = format(input, words);
    if (check) return result === input ? 0 : 1;
    process.stdout.write(result);
    return 0;
  }
  let changed = false;
  let failed = false;
  for (const path of paths) {
    let files: string[];
    try {
      files = sources(path);
    } catch (err) {
      report(err);
      failed = true;
      continue;
    }
    for (const file of files) {
      try {
        const input = readFileSync(file, 'utf8');
        const result = format(input, words, file);
        if (result === input) continue;
        if (!check) writeFileSync(file, result);
        console.log(file);
        changed = true;
      } catch (err) {
        report(err);
        failed = true;
      }
    }
  }
  return failed || (check && changed) ? 1 : 0;
}

function inspect(paths: string[]): number {
  const words = new Words(LANGUAGE);
  const found = new Map<string, Problem>();
  let failed = false;
  if (!paths.length) {
    for (const problem of check(readFileSync(0, 'utf8'), words, { load: (file) => read(file) })) found.set(problem.message, problem);
  }
  for (const path of paths) {
    let files: string[];
    try {
      files = sources(path);
    } catch (err) {
      report(err);
      failed = true;
      continue;
    }
    for (const file of files) {
      try {
        const dir = dirname(file);
        const options = { file, load: (name: string) => read(join(dir, name)), locate: (name: string) => join(dir, name) };
        for (const problem of check(readFileSync(file, 'utf8'), words, options)) found.set(problem.message, problem);
      } catch (err) {
        report(err);
        failed = true;
      }
    }
  }
  for (const problem of found.values()) console.log(problem.message);
  return failed || [...found.values()].some((problem) => problem.kind === 'error') ? 1 : 0;
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function thread(interactive: boolean): Worker {
  const worker = new Worker(new URL(`./thread${extname(new URL(import.meta.url).pathname)}`, import.meta.url), {
    workerData: { interactive, tty: Boolean(process.stdout.isTTY) } satisfies Options,
    resourceLimits: { stackSizeMb: STACK_MB },
  });
  worker.on('error', (err) => {
    throw err;
  });
  return worker;
}

function execute(source: string, args: string[], dir: string): void {
  const worker = thread(false);
  worker.on('message', (reply: Reply) => {
    if (reply.kind === 'out') {
      process.stdout.write(reply.text);
      return;
    }
    if (reply.kind === 'warn' || reply.kind === 'peek') {
      console.error(reply.message);
      return;
    }
    if (reply.kind === 'error') {
      console.error(reply.message);
      process.exitCode = 1;
    }
    void worker.terminate();
  });
  worker.postMessage({ source, args, dir } satisfies Job);
}

function repl(): void {
  const worker = thread(true);
  console.log(`우사기랭 ${pkg.version} (.yaha)\n코드를 쓰고 빈 줄을 넣으면 실행돼. :exit 로 끝내.\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '>>> ' });
  const queue: string[] = [];
  let source = '';
  let busy = false;
  let closed = false;
  const prompt = () => {
    if (!closed) rl.prompt();
  };
  const next = () => {
    while (!busy && queue.length) {
      const line = queue.shift()!;
      if (line === ':exit') {
        queue.length = 0;
        rl.close();
        break;
      }
      if (line !== '') {
        source += line + '\n';
        rl.setPrompt('... ');
      } else if (source) {
        busy = true;
        worker.postMessage({ source } satisfies Job);
        source = '';
        rl.setPrompt('>>> ');
        return;
      }
      prompt();
    }
    if (closed && !busy) void worker.terminate();
  };
  worker.on('message', (reply: Reply) => {
    if (reply.kind === 'out') {
      process.stdout.write(reply.text);
      return;
    }
    if (reply.kind === 'warn' || reply.kind === 'peek') {
      console.error(reply.message);
      return;
    }
    if (reply.kind === 'error') console.error(reply.message);
    busy = false;
    prompt();
    next();
  });
  rl.on('line', (line) => {
    queue.push(line);
    next();
  });
  rl.on('close', () => {
    closed = true;
    next();
  });
  rl.prompt();
}

function main(args: string[]): number | undefined {
  const [command, ...more] = args;
  if (command === '-h' || command === '--help') {
    console.log(USAGE);
    return 0;
  }
  if (command === '-v' || command === '--version') {
    console.log(pkg.version);
    return 0;
  }
  try {
    if (command === undefined) {
      repl();
      return undefined;
    }
    if (command === 'num') {
      if (!/^-?\d+$/.test(more[0] ?? '')) throw new UsagiError('정수를 하나 달래!');
      console.log(encodeNumber(BigInt(more[0])));
      return 0;
    }
    if (command === 'fmt') return tidy(more);
    if (command === 'check') return inspect(more);
    if (command === 'encode') {
      process.stdout.write(encodeText(more.length ? more.join(' ') : readFileSync(0, 'utf8')));
      return 0;
    }
    if (extname(command) !== '.yaha') console.error('하아? .yaha 파일이 아니지만 일단 돌려 볼게... 어떻게든 되어라!');
    execute(readFileSync(command, 'utf8'), more, dirname(resolve(command)));
    return undefined;
  } catch (err) {
    report(err);
    return 1;
  }
}

process.stdout.on('error', (err: { code?: string }) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const code = main(process.argv.slice(2));
if (code !== undefined) process.exitCode = code;
