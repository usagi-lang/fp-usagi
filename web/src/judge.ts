import { LANGUAGE } from '../../src/language.ts';
import { Words } from '../../src/words.ts';
import type { Lesson, Module } from './lessons.ts';

export type Program = { source: string; modules: Module[]; input: string };
export type Attempt = { output: string; error?: string };
export type Verdict = { pass: true } | { pass: false; reason: string };

const words = new Words(LANGUAGE);
const key = (word: string) => JSON.stringify(words.classify(word), (_, value) => (typeof value === 'bigint' ? String(value) : value));
const rows = (text: string) => text.trimEnd().split('\n').map((row) => row.trimEnd());
const code = (text: string) => `\`${text.trimEnd().replace(/\n/g, ' ↵ ')}\``;
const fail = (reason: string): Verdict => ({ pass: false, reason });

function noun(word: string): string {
  switch (words.classify(word).kind) {
    case 'variable':
      return '변수를';
    case 'atom':
      return '아톰을';
    case 'tag':
      return '아톰 생성자를';
    case 'varCall':
    case 'funcCall':
    case 'funcRef':
    case 'funcDecl':
    case 'funcEnd':
      return '함수를';
    default:
      return '키워드를';
  }
}

function difference(output: string, goal: string): string | null {
  const got = rows(output);
  const want = rows(goal);
  const at = want.findIndex((row, i) => row !== got[i]);
  if (at >= 0) {
    if (!output.trim()) return `목표는 ${code(want[0])}인데 출력이 없습니다.`;
    const where = want.length > 1 || got.length > 1 ? `${at + 1}번째 줄의 ` : '';
    return got[at] === undefined ? `${at + 1}번째 줄에 ${code(want[at])}도 나와야 합니다.` : `${where}목표는 ${code(want[at])}, 지금 출력은 ${code(got[at] || ' ')}입니다.`;
  }
  return got.length > want.length ? `목표보다 많이 출력했습니다. ${want.length + 1}번째 줄부터는 없어야 합니다.` : null;
}

function missing(lesson: Lesson, program: Program): string | null {
  const counts = new Map<string, number>();
  for (const source of [program.source, ...program.modules.map((module) => module.code)]) {
    for (const row of source.split('\n')) for (const word of row.split('#')[0].split(/\s+/)) if (word) counts.set(key(word), (counts.get(key(word)) ?? 0) + 1);
  }
  const needed = new Map<string, number>();
  for (const use of lesson.uses ?? []) {
    const choices = Array.isArray(use) ? use : [use];
    if (choices.length > 1) {
      if (!choices.some((word) => counts.has(key(word)))) return `출력은 맞습니다. 이번에는 ${choices.map(code).join(' 또는 ')} ${noun(choices[0])} 써서 풀어 보세요.`;
      continue;
    }
    const [word] = choices;
    const count = (needed.get(word) ?? 0) + 1;
    needed.set(word, count);
    const have = counts.get(key(word)) ?? 0;
    if (have < count) return `출력은 맞습니다. 이번에는 ${code(word)} ${noun(word)} ${have ? '한 번 더 ' : ''}써서 풀어 보세요.`;
  }
  return null;
}

export async function judge(lesson: Lesson, program: Program, first: Attempt | null, attempt: (program: Program) => Promise<Attempt>): Promise<Verdict> {
  const input = lesson.input ?? '';
  const main = first && program.input === input ? first : await attempt({ ...program, input });
  if (main.error !== undefined) return fail('오류가 나서 끝까지 실행하지 못했습니다.');
  const wrong = difference(main.output, lesson.goal);
  if (wrong) return fail(`아직 목표와 다릅니다. ${wrong}`);
  const unused = missing(lesson, program);
  if (unused) return fail(unused);
  for (const trial of lesson.trials ?? []) {
    const source = trial.append ? `${program.source.trimEnd()}\n${trial.append}\n` : program.source;
    const goal = trial.append ? `${lesson.goal}\n${trial.goal}` : trial.goal;
    const result = await attempt({ source, modules: program.modules, input: trial.input ?? input });
    const how = trial.append ? `끝에 ${code(trial.append)} 줄을 더하면` : `입력 ${code(trial.input ?? '')}에서는`;
    if (result.error !== undefined) return fail(`출력은 맞지만 다른 값으로도 확인했습니다. ${how} 오류가 납니다.`);
    if (difference(result.output, goal)) {
      const got = trial.append ? rows(result.output).slice(rows(lesson.goal).length).join('\n') : result.output;
      return fail(`출력은 맞지만 다른 값으로도 확인했습니다. ${how} 목표는 ${code(trial.goal)}, 지금 출력은 ${code(got || ' ')}입니다.`);
    }
  }
  return { pass: true };
}
