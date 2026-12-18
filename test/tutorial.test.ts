import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.ts';
import { format } from '../src/format.ts';
import { run } from '../src/interpreter.ts';
import { LANGUAGE } from '../src/language.ts';
import { tokenize } from '../src/lexer.ts';
import { Words } from '../src/words.ts';
import { judge } from '../web/src/judge.ts';
import type { Attempt, Program, Verdict } from '../web/src/judge.ts';
import { concept, keywordEntry, kinds } from '../web/src/keywords.ts';
import { CHAPTERS, LESSONS, MOVED, STEP_FROM, answerModules, lessonCode, startModules } from '../web/src/lessons.ts';
import { TOUR } from '../web/src/tour.ts';
import type { Lesson } from '../web/src/lessons.ts';

const usagi = new Words(LANGUAGE);
const warnings: string[] = [];

async function attempt({ source, modules, input }: Program): Promise<Attempt> {
  const chars = [...input].map((c) => c.codePointAt(0)!);
  let next = 0;
  let output = '';
  try {
    run(source, {
      write: (text) => { output += text; },
      read: () => (next < chars.length ? chars[next++] : -1),
      load: (file) => modules.find((module) => module.name === file)?.code ?? null,
      warn: ({ message }) => { warnings.push(message); },
    });
    return { output };
  } catch (err) {
    return { output, error: String(err) };
  }
}

const started = (lesson: Lesson): Program => ({ source: lesson.start, modules: startModules(lesson), input: lesson.input ?? '' });
const answered = (lesson: Lesson): Program => ({ source: lesson.answer, modules: answerModules(lesson), input: lesson.input ?? '' });
const find = (id: string) => LESSONS.find((lesson) => lesson.id === id)!;
const lines = (...rows: string[]) => rows.join('\n') + '\n';

async function grade(lesson: Lesson, program: Program): Promise<Verdict> {
  const first = await attempt(program);
  return judge(lesson, program, first.error === undefined ? first : null, attempt);
}

async function reason(lesson: Lesson, source: string, input = lesson.input ?? ''): Promise<string> {
  const verdict = await grade(lesson, { source, modules: answerModules(lesson), input });
  assert.ok(!verdict.pass);
  return verdict.reason;
}

describe('튜토리얼 레슨', () => {
  test('정답은 통과하고 시작 코드는 통과하지 않는다', async () => {
    for (const lesson of LESSONS) {
      assert.deepEqual(await grade(lesson, answered(lesson)), { pass: true }, lesson.title);
      assert.equal((await grade(lesson, started(lesson))).pass, false, lesson.title);
    }
  });

  test('정답은 오류도 경고도 없이 돌고, 검사에서도 문제가 없다', async () => {
    for (const lesson of LESSONS) {
      const program = answered(lesson);
      warnings.length = 0;
      assert.equal((await attempt(program)).error, undefined, lesson.title);
      assert.deepEqual(warnings, [], lesson.title);
      const load = (file: string) => program.modules.find((module) => module.name === file)?.code ?? null;
      assert.deepEqual(check(program.source, usagi, { load }), [], lesson.title);
    }
  });

  test('시작 코드와 정답은 이미 정리된 모양이다', () => {
    for (const lesson of LESSONS) {
      for (const { source, modules } of [started(lesson), answered(lesson)]) {
        for (const code of [source, ...modules.map((module) => module.code)]) assert.equal(format(code, usagi), code, lesson.title);
      }
    }
  });

  test('주소에 쓰는 이름이 겹치지 않고, 모든 레슨에 설명과 할 일이 있다', () => {
    assert.equal(new Set(LESSONS.map((lesson) => lesson.id)).size, LESSONS.length);
    for (const lesson of LESSONS) {
      assert.match(lesson.id, /^[a-z-]+$/);
      assert.ok(lesson.text.length > 0 && lesson.task, lesson.title);
    }
    for (const chapter of CHAPTERS) assert.ok(chapter.lessons.length > 0, chapter.title);
    assert.ok(find(STEP_FROM));
  });

  test('0.14.2의 레슨 주소는 모두 지금 레슨으로 이어진다', () => {
    const ids = new Set(LESSONS.map((lesson) => lesson.id));
    for (const item of TOUR) assert.ok(ids.has(MOVED[item.id] ?? item.id), item.id);
    for (const [from, to] of Object.entries(MOVED)) assert.ok(!ids.has(from) && ids.has(to), from);
  });

  test('꼭 쓰라고 한 단어는 모두 키워드나 변수다', () => {
    for (const lesson of LESSONS) for (const word of (lesson.uses ?? []).flat()) assert.notEqual(usagi.classify(word).kind, 'unknown', `${lesson.title} ${word}`);
  });
});

describe('통과 확인', () => {
  test('어느 줄이 목표와 다른지 알려 준다', async () => {
    const lesson = find('negative');
    assert.equal(await reason(lesson, lesson.start), '아직 목표와 다릅니다. 2번째 줄의 목표는 `-2`, 지금 출력은 `2`입니다.');
    assert.equal(await reason(lesson, lines('미이이야하 야하!!!')), '아직 목표와 다릅니다. 2번째 줄에 `-2`도 나와야 합니다.');
    assert.equal(await reason(lesson, lines('미야아아 우 야하')), '아직 목표와 다릅니다. 목표는 `3`인데 출력이 없습니다.');
    assert.equal(await reason(lesson, `${lesson.answer}미이이야하 야하\n`), '아직 목표와 다릅니다. 목표보다 많이 출력했습니다. 3번째 줄부터는 없어야 합니다.');
  });

  test('답만 바로 출력하면 배울 키워드나 변수를 쓰라고 알려 준다', async () => {
    assert.equal(await reason(find('variables'), lines('미이이야하 야하!!!!!')), '출력은 맞습니다. 이번에는 `우라` 변수를 써서 풀어 보세요.');
    assert.equal(await reason(find('variables'), lines('미야아아 우라 야하!!!!!', '미이이야하 야하!!!!!')), '출력은 맞습니다. 이번에는 `우라` 변수를 한 번 더 써서 풀어 보세요.');
    assert.equal(await reason(find('conditional-expressions'), lines('미이이야하 야하!!!!!!!!!')), '출력은 맞습니다. 이번에는 `푸루루루` 또는 `푸루루` 키워드를 써서 풀어 보세요.');
    assert.equal(await reason(find('calling-functions'), lines('미이이야하 야하!!!!!!!!!!!!!!!!')), '출력은 맞습니다. 이번에는 `하아-` 함수를 써서 풀어 보세요.');
  });

  test('주석에 쓴 단어는 세지 않고, 글자 수가 같은 변수는 같은 변수로 센다', async () => {
    const lesson = find('variables');
    assert.match(await reason(lesson, lines('# 우라 우라', '미이이야하 야하!!!!!')), /^출력은 맞습니다/);
    assert.deepEqual(await grade(lesson, { source: lines('미야아아 우아 야하!!!!!', '미이이야하 우우'), modules: [], input: '' }), { pass: true });
  });

  test('다른 값으로도 확인한다', async () => {
    const lesson = find('functions');
    const fixed = lesson.start.replace('푸릿 우 우', '푸리리릿 우 야하!!!!');
    assert.equal(await reason(lesson, fixed), '출력은 맞지만 다른 값으로도 확인했습니다. 끝에 `미이이야하 하아- 야하!!!!!` 줄을 더하면 목표는 `25`, 지금 출력은 `20`입니다.');
    assert.match(await reason(lesson, lines('미이이야하 야하!!!!!!!!!!!!!!!!')), /줄을 더하면 오류가 납니다\.$/);
  });

  test('입력을 바꿔 실행해도 레슨의 입력으로 확인하고, 다른 입력도 넣어 본다', async () => {
    const lesson = find('reading-lines');
    assert.deepEqual(await grade(lesson, { ...answered(lesson), input: '1\n' }), { pass: true });
    const fixed = lines('미야아아 우 야푸푸푸', '미이이야하 야하!!', '미이이이이이야하 유후후 우');
    assert.equal(await reason(lesson, fixed), '출력은 맞지만 다른 값으로도 확인했습니다. 입력 `치이카와`에서는 목표는 `1 ↵ 치이카와`, 지금 출력은 `2 ↵ 치이카와`입니다.');
  });
});

const tokens = (code: string) => tokenize(code, usagi).map((token) => token.text);

function editSize(before: string, after: string): number {
  const a = tokens(before);
  const b = tokens(after);
  let row = new Array<number>(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = word === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return a.length + b.length - 2 * row[b.length];
}

const allCode = (lesson: Lesson, pick: 'start' | 'answer') => [lesson[pick], ...(lesson.modules ?? []).map((module) => module[pick])].join('\n');

describe('난이도', () => {
  test('레슨마다 새 개념은 둘을 넘지 않는다', () => {
    const seen = new Set<string>();
    for (const lesson of LESSONS) {
      const fresh = new Set(kinds(lessonCode(lesson)).map(concept).filter((group) => !seen.has(group)));
      assert.ok(fresh.size <= 2, `${lesson.title}: ${[...fresh].join(', ')}`);
      for (const group of fresh) seen.add(group);
    }
  });

  test('새로 나온 키워드는 그 레슨의 설명이나 할 일에 적혀 있다', () => {
    const seen = new Set<string>();
    for (const lesson of LESSONS) {
      const told = new Set([...[...lesson.text, lesson.task].join(' ').matchAll(/`([^`]+)`/g)].flatMap((match) => kinds(match[1]).map(concept)));
      for (const group of new Set(kinds(lessonCode(lesson)).map(concept))) {
        if (!seen.has(group)) assert.ok(told.has(group), `${lesson.title}: ${group}`);
        seen.add(group);
      }
    }
  });

  test('시작 코드에서 정답까지 고칠 단어가 다섯 개를 넘지 않는다', () => {
    for (const lesson of LESSONS) {
      const size = editSize(allCode(lesson, 'start'), allCode(lesson, 'answer'));
      assert.ok(size > 0 && size <= 5, `${lesson.title}: ${size}`);
    }
  });

  test('레슨마다 힌트가 한두 개 있다', () => {
    for (const lesson of LESSONS) assert.ok(lesson.hints.length >= 1 && lesson.hints.length <= 2, lesson.title);
  });

  test('레슨에 나오는 키워드는 모두 키워드 상자에 뜻이 있다', () => {
    for (const lesson of LESSONS) for (const kind of kinds(lessonCode(lesson))) assert.ok(keywordEntry(kind), `${lesson.title}: ${kind}`);
  });
});
