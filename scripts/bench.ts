import { readFileSync, readdirSync } from 'node:fs';
import { run } from '../src/interpreter.ts';
import { encodeNumber } from '../src/encode.ts';

const n = (value: number) => encodeNumber(BigInt(value));
const lines = (...rows: string[]) => rows.join('\n') + '\n';
const examples = new URL('../examples/', import.meta.url);
const inputs: Record<string, string> = { 'groups.yaha': '3\n4\n' };

function execute(source: string, input = ''): string {
  const chars = [...input].map((char) => char.codePointAt(0)!);
  let at = 0;
  let out = '';
  run(source, { write: (text) => { out += text; }, read: () => (at < chars.length ? chars[at++] : -1), load: () => null });
  return out;
}

const sum = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야 야하', '푸루야 푸릿 우 하아- 푸리릿 우 야하!', '하아?');
const files = readdirSync(examples).filter((file) => file.endsWith('.yaha'));

const cases: [string, () => string][] = [
  ['fib 24', () => execute(lines('우라-야하! 하아! 우', '푸루야 푸루루 우 야하!! 우 푸릿 하아- 푸리릿 우 야하! 하아- 푸리릿 우 야하!!', '하아?', `미이이야하 하아- ${n(24)}`))],
  ['꼬리 재귀 100만 번', () => execute(lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 야하 우라 하아- 푸리릿 우 야하! 푸릿 우라 야하!', '하아?', `미이이야하 하아- ${n(1000000)} 야하`))],
  ['꼬리 호출이 아닌 재귀 10만 단계', () => execute(sum + `미이이야하 하아- ${n(100000)}\n`)],
  ['match 재귀로 리스트 합 300개 × 300번', () => execute(lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  우이 야하', '  유후 우라 우라라 푸릿 우라 하아- 우라라', '하?', '하아?', `미야아아 우라라라 유후후후후 야하! ${n(300)}`, `미이이야하 야아아앗 이 푸릿 야하 야앗 우라-야하! 우라라라라 하! 푸루야 하아- 우라라라 하? 유후후후후 야하! ${n(300)}`))],
  ['map과 fold 10만 개', () => execute(lines(`미야아아 우 유후후후후 야하! ${n(100000)}`, '미야아아 우라 야앗 우라-야하! 우 하! 푸루야 푸리리릿 우 우 하? 우', '미이이야하 야아아앗 이 푸릿 야하 우라'))],
  ['입력 20만 줄 합', () => execute('미이이야하 야아아앗 이 푸릿 야하 야아아아앗 이 야푸야하 야푸푸푸\n', Array.from({ length: 200000 }, (_, k) => String(k % 1000)).join('\n') + '\n')],
  [`예제 ${files.length}개`, () => files.map((file) => execute(readFileSync(new URL(file, examples), 'utf8'), inputs[file] ?? 'ab\n')).join('')],
];

function median(task: () => string, rounds = 7): number {
  task();
  task();
  const times: number[] = [];
  for (let k = 0; k < rounds; k++) {
    const start = performance.now();
    task();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(rounds / 2)];
}

for (const [name, task] of cases) console.log(`${median(task).toFixed(1).padStart(8)}ms  ${name}`);
