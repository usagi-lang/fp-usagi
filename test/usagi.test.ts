import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Session, run } from '../src/interpreter.ts';
import { encodeList, encodeNumber, encodeText } from '../src/encode.ts';
import { UsagiError, explain } from '../src/error.ts';
import type { Peek, Warning } from '../src/error.ts';

function io(input: string, args: string[] = []) {
  const chars = [...input].map((c) => c.codePointAt(0)!);
  const out = { text: '' };
  return { out, io: { write: (text: string) => { out.text += text; }, read: () => chars.shift() ?? -1, args } };
}

function exec(source: string, input = '', args: string[] = []): string {
  const { out, io: handle } = io(input, args);
  run(source, handle);
  return out.text;
}

function warnings(source: string): { text: string; warned: Warning[] } {
  const warned: Warning[] = [];
  let text = '';
  run(source, { write: (chunk) => { text += chunk; }, read: () => -1, warn: (warning) => warned.push(warning) });
  return { text, warned };
}

const lines = (...rows: string[]) => rows.join('\n') + '\n';
const example = (name: string) => readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8');

function project(source: string, files: Record<string, string>, missing?: string): { text: string; warned: Warning[] } {
  const warned: Warning[] = [];
  let text = '';
  run(source, { write: (chunk) => { text += chunk; }, read: () => -1, load: (file) => files[file] ?? null, missing, warn: (warning) => warned.push(warning) });
  return { text, warned };
}

function projectFails(source: string, files: Record<string, string>, expected: string): void {
  assert.throws(() => project(source, files), (err: unknown) => err instanceof UsagiError && err.message.includes(expected));
}

function fails(source: string, expected: RegExp | string): void {
  assert.throws(
    () => exec(source),
    (err: unknown) =>
      err instanceof UsagiError &&
      (typeof expected === 'string' ? err.message.includes(expected) : expected.test(err.message)),
  );
}

describe('예제', () => {
  test('hello', () => assert.equal(exec(example('hello.yaha')), 'Hello, world!\n'));
  test('factorial', () => assert.equal(exec(example('factorial.yaha')), '2432902008176640000\n'));
  test('fibonacci', () => assert.equal(exec(example('fibonacci.yaha')), '6765\n'));
  test('gcd', () => assert.equal(exec(example('gcd.yaha')), '12\n'));
  test('sort', () => assert.equal(exec(example('sort.yaha')), lines('[1, 2, 3, 5, 8, 9]', '1', '2', '28')));
  test('twice', () => assert.equal(exec(example('twice.yaha')), '16\n81\n'));
  test('closure-list', () => assert.equal(exec(example('closure-list.yaha')), lines('1', '2', '3', '4', '5', '1', '4', '9', '16', '25', '55')));
  test('list', () => {
    assert.equal(exec(example('list.yaha')), lines('[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]', '[1, 4, 9, 16, 25, 36, 49, 64, 81, 100]', '[1, 3, 5, 7, 9]', '385'));
  });
  test('primes', () => assert.equal(exec(example('primes.yaha')), '[2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]\n'));
  test('reverse', () => assert.equal(exec(example('reverse.yaha'), '우사기랭!\n다음 줄'), '!랭기사우\n'));
  test('echo', () => assert.equal(exec(example('echo.yaha'), '야하! 우라~\n'), '야하! 우라~\n'));
  test('calc', () => {
    assert.equal(exec(example('calc.yaha')), lines('[우라라랏, [[우라랏, [[우랏, 1], [우랏, 2]]], [우라랏, [[우랏, 3], [우랏, 4]]]]]', '21'));
  });
  test('stats', () => {
    const files = { '우라랏.yaha': example('stats/우라랏.yaha') };
    assert.equal(project(example('stats/main.yaha'), files).text, lines('24', '6', '8'));
  });
  test('groups', () => {
    assert.equal(exec(example('groups.yaha'), '3\n4\n\n10\n\n1\n2\n5\n'), lines('7 10 8', '10'));
    assert.equal(exec(example('groups.yaha')), lines('0', '0'));
  });
  test('fizzbuzz', () => {
    const expected = Array.from({ length: 100 }, (_, k) => {
      const i = k + 1;
      return i % 15 === 0 ? 'FizzBuzz' : i % 3 === 0 ? 'Fizz' : i % 5 === 0 ? 'Buzz' : String(i);
    });
    assert.equal(exec(example('fizzbuzz.yaha')), lines(...expected));
  });
});

describe('숫자와 변수', () => {
  test('야하 뒤 느낌표 개수가 값이고 이 를 붙일 때마다 부호가 바뀐다', () => {
    assert.equal(exec(lines('미이이야하 야하', '미이이야하 야하!!!', '미이이야하 이야하!!!', '미이이야하 이이야하!!!')), lines('0', '3', '-3', '3'));
  });

  test('변수는 글자 수로만 구분한다', () => {
    assert.equal(exec(lines('미야아아 우라 야하!!!!!', '미이이야하 우우', '미이이야하 우아')), lines('5', '5'));
  });

  test('묶지 않은 변수는 오류', () => {
    fails('미이이야하 우라라', "'우라라'... 처음 보는 변수래! 글자 수가 3인 변수는 정의되지 않았어");
    fails('미이이야하 우-', "'우-'... 처음 보는 변수래! 글자 수가 1인 변수는 정의되지 않았어");
  });

  test('고르지 않은 조건식 분기의 묶지 않은 변수는 괜찮다', () => {
    assert.equal(exec('미이이야하 푸루 야하 야하 야하! 우라라'), '1\n');
  });

  test('다시 묶으면 앞의 값을 가린다', () => {
    assert.equal(exec(lines('미야아아 우 야하!', '미야아아 우 푸릿 우 야하!!', '미이이야하 우')), '3\n');
  });
});

describe('계산과 조건', () => {
  test('사칙연산은 전위 표기', () => {
    assert.equal(exec('미이이야하 푸릿 야하!! 야하!!!'), '5\n');
    assert.equal(exec('미이이야하 푸리릿 야하! 야하!!!'), '-2\n');
    assert.equal(exec('미이이야하 푸리리릿 야하!! 야하!!!'), '6\n');
    assert.equal(exec('미이이야하 푸리리리릿 이야하!!!!!!! 야하!!'), '-3\n');
  });

  test('푸리리리리릿 은 나머지이고 부호는 나뉘는 수를 따른다', () => {
    assert.equal(exec('미이이야하 푸리리리리릿 야하!!!!!!! 야하!!!'), '1\n');
    assert.equal(exec('미이이야하 푸리리리리릿 이야하!!!!!!! 야하!!'), '-1\n');
    assert.equal(exec('미이이야하 푸리리리리릿 야하!!!!!!! 이야하!!'), '1\n');
  });

  test('큰 정수도 정확하다', () => {
    assert.equal(exec(`미이이야하 푸리리릿 ${encodeNumber(10n ** 20n)} ${encodeNumber(10n ** 20n)}`), `${10n ** 40n}\n`);
  });

  test('푸루 / 푸루루 / 푸루루루 는 같다 / 작다 / 크다', () => {
    const check = (op: string, a: number, b: number) =>
      exec(`${op} ${encodeNumber(BigInt(a))} ${encodeNumber(BigInt(b))} 미이이야하 야하!`);
    assert.equal(check('푸루', 2, 2), '1\n');
    assert.equal(check('푸루', 2, 3), '');
    assert.equal(check('푸루루', 2, 3), '1\n');
    assert.equal(check('푸루루루', 3, 2), '1\n');
  });

  test('비교 말을 이어 쓰면 OR', () => {
    assert.equal(exec('푸루 푸루루 야하!! 야하!! 미이이야하 야하!'), '1\n');
    assert.equal(exec('푸루 푸루루 야하!!! 야하!! 미이이야하 야하!'), '');
  });

  test('조건이 거짓이면 다음 문장이나 블록 하나를 건너뛴다', () => {
    assert.equal(exec(lines('푸루 야하! 야하!! 미이이야하 야하!', '미이이야하 야하!!')), '2\n');
    assert.equal(exec(lines('푸루 야하! 야하!! 하! 미이이야하 야하! 미이이야하 야하! 하?', '미이이야하 야하!!')), '2\n');
  });

  test('블록 없는 중첩 조건문도 건너뛴다', () => {
    assert.equal(exec(lines('푸루 야하! 야하!! 푸루 야하! 야하! 미이이야하 야하!', '미이이야하 야하!!')), '2\n');
  });

  test('값 자리의 푸루 는 조건식이다', () => {
    assert.equal(exec('미이이야하 푸루루 야하!! 야하!!! 야하!!!!!!! 야하!!!!!!!!'), '7\n');
    assert.equal(exec('미이이야하 푸루루루 야하!! 야하!!! 야하!!!!!!! 야하!!!!!!!!'), '8\n');
    assert.equal(exec('미이이야하 푸루 푸루루 야하!!! 야하!!! 야하! 야하'), '1\n');
  });

  test('조건식은 고른 쪽만 계산한다', () => {
    assert.equal(exec('미이이야하 푸루 야하 야하 야하!! 푸리리리릿 야하! 야하'), '2\n');
    assert.equal(exec('미이이야하 푸루 야하 야하! 푸리리리릿 야하! 야하 야하!!!'), '3\n');
    assert.equal(exec(lines('미이이야하 푸루 야하 야하 야하 야푸', '미이이야하 야푸'), 'A'), lines('0', '65'));
  });

  test('조건식은 겹쳐 쓸 수 있다', () => {
    const sign = (n: number) => exec(`미이이야하 푸루루 ${encodeNumber(BigInt(n))} 야하 이야하! 푸루 ${encodeNumber(BigInt(n))} 야하 야하 야하!`);
    assert.equal(sign(-5), '-1\n');
    assert.equal(sign(0), '0\n');
    assert.equal(sign(5), '1\n');
  });

  test('푸루 는 함수도 비교한다', () => {
    assert.equal(exec(lines('우라-야하! 하아!', '하아?', '우라-야하! 하아아!', '하아아?', '미이이야하 푸루 하아 하아 야하! 야하', '미이이야하 푸루 하아 하아아 야하! 야하')), lines('1', '0'));
  });

  test('블록 안에서 묶은 값은 블록 밖에서 보이지 않는다', () => {
    assert.equal(exec(lines('미야아아 우 야하!', '푸루 야하 야하 하! 미야아아 우 야하!! 미이이야하 우 하?', '미이이야하 우')), lines('2', '1'));
  });
});

describe('함수', () => {
  test('선언하기 전에 불러도 된다', () => {
    assert.equal(exec(lines('미이이야하 하아- 야하!!', '우라-야하! 하아! 우', '푸루야 푸릿 우 우', '하아?')), '4\n');
  });

  test('푸루야 가 없거나 비어 있으면 0', () => {
    assert.equal(exec(lines('우라-야하! 하아!', '하아?', '우라-야하! 하아아!', '푸루야', '하아아?', '미이이야하 하아-', '미이이야하 하아아-')), lines('0', '0'));
  });

  test('이름 있는 함수는 선언한 자리까지 묶은 값을 본다', () => {
    assert.equal(exec(lines('미야아아 우라 야하!!!!!', '우라-야하! 하아! 우우우', '푸루야 우라', '하아?', '미이이야하 하아- 야하!')), '5\n');
    fails(lines('우라-야하! 하아!', '푸루야 우라', '하아?', '미야아아 우라 야하!!!!!', '미이이야하 하아-'), "'우라'... 처음 보는 변수래! 글자 수가 2인 변수는 정의되지 않았어");
  });

  test('함수 안의 함수는 본문 앞쪽에서 묶은 값을 본다', () => {
    const source = lines('우라-야하! 하아! 우', '미야아아 우라 푸리리릿 우 우', '우라-야하! 하아아! 우라라', '푸루야 푸릿 우라 우라라', '하아아?', '푸루야 하아아- 야하!', '하아?', '미이이야하 하아- 야하!!!');
    assert.equal(exec(source), '10\n');
  });

  test('선언 자리를 지나도 같은 함수다', () => {
    assert.equal(exec(lines('미야아아 우 하아', '미야아아 우라 야하!!', '우라-야하! 하아!', '푸루야 우라', '하아?', '미이이야하 푸루 우 하아 야하! 야하', '미이이야하 우-')), lines('1', '2'));
  });

  test('푸루야 는 같은 줄의 값만 돌려준다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야', '푸루 우 야하! 푸루야 야하!!!', '푸루야 야하!!!!!!!', '하아?', '미이이야하 하아- 야하', '미이이야하 하아- 야하!', '미이이야하 하아- 야하!!');
    assert.equal(exec(source), lines('0', '3', '7'));
  });

  test('함수 안의 함수는 바깥 매개변수를 기억한다', () => {
    const source = lines('우라-야하! 하아! 우', '우라-야하! 하아아! 우라', '푸루야 푸릿 우 우라', '하아아?', '푸루야 하아아- 야하!!', '하아?', '미이이야하 하아- 야하!!!!!');
    assert.equal(exec(source), '7\n');
  });

  test('이름 없는 함수는 그 자리의 값을 기억한다', () => {
    const source = lines('미야아아 우 야하!!!', '미야아아 우라 우라-야하! 우우우 하! 푸루야 푸리리릿 우 우우우 하?', '미야아아 우 야하!!!!!!!!!!', '미이이야하 우라- 야하!!');
    assert.equal(exec(source), '6\n');
  });

  test('함수를 값으로 넘기고 변수에 담아 부른다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 우- 우라', '하아?', '우라-야하! 하아아! 우', '푸루야 푸릿 우 우', '하아아?', '미이이야하 하아- 하아아 야하!!!!!', '미이이야하 하아아');
    assert.equal(exec(source), lines('10', '하아아'));
  });

  test('꼬리 재귀는 십만 번 돌아도 멀쩡하다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루 우 야하 푸루야 우라', '푸루야 하아- 푸리릿 우 야하! 푸릿 우라 우', '하아?', `미이이야하 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '5000050000\n');
  });

  test('조건식 안의 꼬리 호출도 스택을 쓰지 않는다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 야하 우라 하아- 푸리릿 우 야하! 푸릿 우라 우', '하아?', `미이이야하 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '5000050000\n');
  });

  test('세션은 묶은 값과 함수를 이어서 기억한다', () => {
    const { out, io: handle } = io('');
    const session = new Session(handle);
    session.run(lines('미야아아 우 야하!!!', '우라-야하! 하아! 우라', '푸루야 푸릿 우라 우라', '하아?'));
    session.run('미이이야하 하아- 우');
    assert.equal(out.text, '6\n');
  });
});

describe('깊은 재귀', () => {
  const sum = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야 야하', '푸루야 푸릿 우 하아- 푸리릿 우 야하!', '하아?');

  test('꼬리 호출이 아닌 재귀도 10만 단계까지 들어간다', () => {
    assert.equal(exec(sum + `미이이야하 하아- ${encodeNumber(100000n)}`), '5000050000\n');
  });

  test('직접 짠 map도 10만 개 리스트를 다룬다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  우이 우이', '  유후 우라 우라라 유후 푸릿 우라 야하! 하아- 우라라', '하?', '하아?', `미야아아 우 하아- 유후후후후 야하! ${encodeNumber(100000n)}`, '미이이야하 유후후후후후 우', '미이이야하 유후후 우');
    assert.equal(exec(source), lines('100000', '2'));
  });

  test('리스트 함수에 넘긴 함수 안에서도 깊이 들어간다', () => {
    assert.equal(exec(sum + `미이이야하 야앗 하아 유후 ${encodeNumber(100000n)} 유후 야하!!! 우이`), '[5000050000, 6]\n');
  });

  test('match, 가드, 파이프, 합성, 뒤집기를 거쳐도 깊이 들어간다', () => {
    const source = lines(
      '우라-야하! 하아! 우',
      '미야아아 우라 후으으으응 이 푸리릿',
      '푸루야 푸루루루루 우 하!',
      '  야하 야하',
      '  야 야? 푸루루 우 야하 우',
      '  야 푸릿 야하! 후으으응 우라- 야하! 우 후으응 하아 후응 이 푸릿 야하',
      '하?',
      '하아?',
      `미이이야하 하아- ${encodeNumber(100000n)}`,
    );
    assert.equal(exec(source), '100000\n');
  });

  test('모듈에서 가져온 함수도 깊이 들어간다', () => {
    const { text } = project(`미야아아 우 야푸푸푸푸푸 우라랏\n미이이야하 우- ${encodeNumber(100000n)}\n`, { '우라랏.yaha': sum + '푸루야 하아\n' });
    assert.equal(text, '5000050000\n');
  });

  test('50만 단계를 넘으면 그 호출을 가리키며 멈춘다', () => {
    assert.throws(
      () => exec(sum + `미이이야하 하아- ${encodeNumber(500000n)}`),
      (err: unknown) => err instanceof UsagiError && err.message === "하아? 하아? (3줄 10칸) 너무 깊이 들어갔어~ 함수 호출이 50만 단계를 넘게 겹쳤대! 재귀가 끝나는지 먼저 보고, 끝나는 재귀라면 '푸루야' 바로 뒤에서 부르는 꼬리 호출로 바꾸면 돼" && err.pos?.line === 3 && err.pos.col === 10,
    );
    assert.equal(exec(sum + `미이이야하 하아- ${encodeNumber(499999n)}`), `${499999n * 500000n / 2n}\n`);
  });

  test('깊이 겹친 값을 출력하다 넘치면 알려 준다', () => {
    const source = lines(`미야아아 우 야아아앗 우라-야하! 우 우라 하! 푸루야 유후 우 우이 하? 우이 유후후후후 야하! ${encodeNumber(200000n)}`, '미이이야하 유후후후후후 우', '미이이야하 우');
    fails(source, '값이나 식이 너무 깊이 겹쳐 있대!');
  });

  test('깊이 멈춘 뒤에도 세션은 처음부터 다시 센다', () => {
    const { out, io: handle } = io('');
    const session = new Session(handle);
    session.run(sum);
    assert.throws(() => session.run(`미이이야하 하아- ${encodeNumber(600000n)}`), (err: unknown) => err instanceof UsagiError && err.message.includes('50만 단계'));
    session.run(`미이이야하 하아- ${encodeNumber(400000n)}`);
    assert.equal(out.text, `${400000n * 400001n / 2n}\n`);
  });
});

describe('목록', () => {
  const list = (...items: number[]) => items.reduceRight((rest, n) => `유후 ${encodeNumber(BigInt(n))} ${rest}`, '우이');

  test('우이 는 빈 목록이고 유후 는 앞에 값을 붙인다', () => {
    assert.equal(exec(lines('미이이야하 우이', `미이이야하 ${list(1, 2, 3)}`)), lines('[]', '[1, 2, 3]'));
  });

  test('유후후 는 첫 값, 유후후후 는 나머지', () => {
    assert.equal(exec(lines(`미이이야하 유후후 ${list(7, 8, 9)}`, `미이이야하 유후후후 ${list(7, 8, 9)}`, `미이이야하 유후후후 ${list(7)}`)), lines('7', '[8, 9]', '[]'));
  });

  test('목록 안에 목록과 함수를 넣을 수 있다', () => {
    assert.equal(exec(lines('우라-야하! 하아!', '하아?', `미이이야하 유후 ${list(1)} 유후 우이 유후 하아 우이`)), '[[1], [], 하아]\n');
  });

  test('유후후후후 는 두 수 사이의 정수 목록', () => {
    assert.equal(exec(lines('미이이야하 유후후후후 이야하!! 야하!!', '미이이야하 유후후후후 야하!!! 야하!')), lines('[-2, -1, 0, 1, 2]', '[]'));
  });

  test('야앗 은 map, 야아앗 은 filter, 야아아앗 은 fold', () => {
    const range = '유후후후후 야하! 야하!!!!!!';
    assert.equal(exec(`미이이야하 야앗 우라-야하! 우 하! 푸루야 푸릿 우 우 하? ${range}`), '[2, 4, 6, 8, 10, 12]\n');
    assert.equal(exec(`미이이야하 야아앗 우라-야하! 우 하! 푸루야 푸루루루 우 야하!!! 야하! 야하 하? ${range}`), '[4, 5, 6]\n');
    assert.equal(exec(`미이이야하 야아아앗 우라-야하! 우 우라 하! 푸루야 유후 우라 우 하? 우이 ${range}`), '[6, 5, 4, 3, 2, 1]\n');
  });

  test('이름 있는 함수도 넘길 수 있다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸리리릿 우 우', '하아?', `미이이야하 야앗 하아 ${list(1, 2, 3)}`);
    assert.equal(exec(source), '[1, 4, 9]\n');
  });

  test('푸루 는 목록을 값으로 비교한다', () => {
    assert.equal(exec(lines(
      `미이이야하 푸루 ${list(1, 2)} ${list(1, 2)} 야하! 야하`,
      `미이이야하 푸루 ${list(1, 2)} ${list(1, 3)} 야하! 야하`,
      `미이이야하 푸루 ${list(1)} 우이 야하! 야하`,
      '미이이야하 푸루 우이 우이 야하! 야하',
      '미이이야하 푸루 우이 야하 야하! 야하',
    )), lines('1', '0', '0', '1', '0'));
  });

  test('빈 목록을 조건으로 재귀한다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 우이 우라 하아- 유후후후 우 푸릿 우라 유후후 우', '하아?', `미이이야하 하아- 유후후후후 야하! ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '5000050000\n');
  });

  test('긴 목록도 멀쩡하다', () => {
    assert.equal(exec(`미이이야하 야아아앗 우라-야하! 우 우라 하! 푸루야 푸릿 우 우라 하? 야하 야앗 우라-야하! 우 하! 푸루야 푸리리릿 우 야하!! 하? 유후후후후 야하! ${encodeNumber(200000n)}`), `${200000n * 200001n}\n`);
  });

  test('미이이이이야하 는 글자 목록을 한 번에 출력한다', () => {
    assert.equal(exec(`미이이이이야하 ${list(0xc6b0, 0xb77c, 33, 10)}`), '우라!\n');
    assert.equal(exec('미이이이이야하 우이'), '');
  });

  test('목록은 바뀌지 않는다', () => {
    const source = lines(`미야아아 우 ${list(2, 3)}`, '미야아아 우라 유후 야하! 우', '미이이야하 우', '미이이야하 우라');
    assert.equal(exec(source), lines('[2, 3]', '[1, 2, 3]'));
  });
});

describe('부분 적용, 합성, 파이프', () => {
  const add = lines('우라-야하! 하아! 우 우라', '푸루야 푸릿 우 우라', '하아?');
  const mul = lines('우라-야하! 하아아! 우 우라', '푸루야 푸리리릿 우 우라', '하아아?');

  test('후응 은 첫 매개변수를 채운 함수를 만든다', () => {
    assert.equal(exec(add + lines('미야아아 우 후응 하아 야하!!!!!!!!!!', '미이이야하 우- 야하!!!')), '13\n');
    assert.equal(exec(lines('미야아아 우 후응 우라-야하! 우 우라 하! 푸루야 푸리릿 우 우라 하? 야하!!!!!!!!!!', '미이이야하 우- 야하!!!')), '7\n');
  });

  test('후응 을 거듭하면 매개변수를 차례로 채운다', () => {
    assert.equal(exec(add + lines('미야아아 우 후응 후응 하아 야하!! 야하!!!', '미이이야하 우-')), '5\n');
  });

  test('부분 적용한 함수를 목록 함수에 넘긴다', () => {
    assert.equal(exec(mul + '미이이야하 야앗 후응 하아아 야하!!! 유후후후후 야하! 야하!!!!\n'), '[3, 6, 9, 12]\n');
  });

  test('후으응 은 앞의 함수를 먼저, 뒤의 함수를 나중에 적용한다', () => {
    const source = add + mul + lines('미야아아 우 후으응 후응 하아 야하!!!!!!!!!! 후응 하아아 야하!!', '미이이야하 우- 야하!');
    assert.equal(exec(source), '22\n');
  });

  test('합성한 함수는 앞 함수의 매개변수 개수를 따른다', () => {
    const source = add + mul + lines('미야아아 우 후으응 하아 후응 하아아 야하!!', '미이이야하 우- 야하!!! 야하!!!!', '미이이야하 후으으응 야하!! 후응 우 야하!');
    assert.equal(exec(source), lines('14', '6'));
  });

  test('후으으응 은 값을 함수에 넘기고, 이어 쓰면 왼쪽부터 차례로 적용한다', () => {
    assert.equal(exec(add + mul + '미이이야하 후으으응 후으으응 야하!!! 후응 하아 야하!!!!!!!!!! 후응 하아아 야하!!\n'), '26\n');
  });

  test('푸루야 바로 뒤의 후으으응 도 꼬리 호출이다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 야하 우라 후으으응 푸릿 우라 우 후응 하아 푸리릿 우 야하!', '하아?', `미이이야하 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '5000050000\n');
  });

  test('만든 함수도 값이라서 출력하고 비교할 수 있다', () => {
    assert.equal(exec(add + lines('미야아아 우 후응 하아 야하!', '미이이야하 우', '미이이야하 후으응 우 우', '미이이야하 푸루 우 우 야하! 야하', '미이이야하 푸루 우 후응 하아 야하! 야하! 야하')), lines('하아', '후으응', '1', '0'));
  });
});

describe('우사기 말을 함수로', () => {
  test('이 는 계산 말을 함수로 만든다', () => {
    assert.equal(exec('미이이야하 야아아앗 이 푸릿 야하 유후후후후 야하! 야하!!!!!!!!!!\n'), '55\n');
    assert.equal(exec('미이이야하 야아아앗 이 푸리리릿 야하! 유후후후후 야하! 야하!!!!!\n'), '120\n');
    assert.equal(exec('미야아아 우 이 푸리릿\n미이이야하 우- 야하!!!!!!! 야하!!\n'), '5\n');
  });

  test('부분 적용과 함께 쓴다', () => {
    assert.equal(exec('미이이야하 야앗 후응 이 푸리리릿 야하!! 유후후후후 야하! 야하!!!!!\n'), '[2, 4, 6, 8, 10]\n');
  });

  test('비교 말은 1과 0을 돌려주고, 이어 쓰면 OR가 된다', () => {
    assert.equal(exec('미야아아 우 이 푸루루\n미이이야하 우- 야하! 야하!!\n미이이야하 우- 야하!! 야하!\n'), lines('1', '0'));
    assert.equal(exec('미이이야하 야아앗 후응 이 푸루루 야하!!! 유후후후후 야하! 야하!!!!!!\n'), '[4, 5, 6]\n');
    assert.equal(exec('미이이야하 야아앗 후응 이 푸루루루 푸루 야하!!! 유후후후후 야하! 야하!!!!!!\n'), '[1, 2, 3]\n');
  });

  test('목록 말과 목록 함수도 함수가 된다', () => {
    const pairs = '유후 유후 야하! 유후 야하!! 우이 유후 유후 야하!!! 우이 우이';
    assert.equal(exec(`미이이야하 야앗 이 유후후 ${pairs}\n`), '[1, 3]\n');
    assert.equal(exec(`미이이야하 야앗 이 유후후후 ${pairs}\n`), '[[2], []]\n');
    assert.equal(exec('미이이야하 후으으응 유후후후후 야하! 야하!!! 후응 이 야앗 후응 이 푸릿 야하!!!!!!!!!!\n'), '[11, 12, 13]\n');
    assert.equal(exec('미야아아 우 후으응 이 유후후후 이 유후후\n미이이야하 우- 유후 야하! 유후 야하!! 우이\n'), '2\n');
  });

  test('출력하면 말 이름이 나오고, 같은 말이면 같은 함수다', () => {
    assert.equal(exec('미이이야하 이 푸릿\n미이이야하 이 푸루 푸루루\n'), lines('푸릿', '푸루 푸루루'));
    assert.equal(exec('미이이야하 푸루 이 푸릿 이 푸릿 야하! 야하\n'), '1\n');
    assert.equal(exec('미이이야하 푸루 이 푸릿 이 푸리릿 야하! 야하\n'), '0\n');
    assert.equal(exec('미이이야하 푸루 후응 이 푸릿 야하! 후응 이 푸릿 야하!! 야하! 야하\n'), '0\n');
  });

  test('푸루야 바로 뒤에서 불러도 된다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 우- 우라 우라', '하아?', '미이이야하 하아- 이 푸리리릿 야하!!!!!!!');
    assert.equal(exec(source), '49\n');
  });

  test('고르지 않은 쪽의 이 는 계산하지 않는다', () => {
    assert.equal(exec('미이이야하 푸루 야하 야하! 이 유후후 야하!!!\n'), '3\n');
  });
});

describe('나눠 묶기', () => {
  test('유후 로 첫 값과 나머지를 한 번에 묶는다', () => {
    assert.equal(exec('미야아아 유후 우 우라 유후후후후 야하! 야하!!!!!\n미이이야하 우\n미이이야하 우라\n'), lines('1', '[2, 3, 4, 5]'));
  });

  test('겹쳐 쓰면 앞에서부터 여러 값을 묶는다', () => {
    assert.equal(exec('미야아아 유후 우 유후 우라 우라라 유후후후후 야하! 야하!!!!!\n미이이야하 우\n미이이야하 우라\n미이이야하 우라라\n'), lines('1', '2', '[3, 4, 5]'));
    assert.equal(exec('미야아아 유후 유후 우 우라 우라라 유후 유후 야하!!! 우이 우이\n미이이야하 우\n미이이야하 우라\n미이이야하 우라라\n'), lines('3', '[]', '[]'));
  });

  test('묶는 값은 묶기 전의 이름으로 계산한다', () => {
    assert.equal(exec('미야아아 우 유후후후후 야하! 야하!!!\n미야아아 유후 우라 우 우\n미이이야하 우라\n미이이야하 우\n'), lines('1', '[2, 3]'));
  });

  test('목록 재귀에 쓴다', () => {
    const insert = lines(
      '우라-야하! 하아! 우 우라',
      '푸루 우 우이 푸루야 유후 우라 우이',
      '미야아아 유후 우라라 우라라라 우',
      '푸루야 푸루루 우라 우라라 유후 우라 우 유후 우라라 하아- 우라라라 우라',
      '하아?',
    );
    assert.equal(exec(insert + '미이이야하 야아아앗 하아 우이 유후 야하!!! 유후 야하! 유후 야하!!!! 유후 야하!! 우이\n'), '[1, 2, 3, 4]\n');
  });

  test('블록 안에서 나눠 묶은 값은 블록 밖에서 안 보인다', () => {
    assert.equal(exec(lines('미야아아 우 야하!!!!!!!', '푸루 야하 야하 하!', '  미야아아 유후 우 우라 유후 야하! 우이', '  미이이야하 우', '하?', '미이이야하 우')), lines('1', '7'));
  });

  test('건너뛰는 조건문 안의 나눠 묶기는 계산하지 않는다', () => {
    assert.equal(exec(lines('푸루 야하 야하! 미야아아 유후 우 우라 우이', '미이이야하 야하!')), '1\n');
  });
});

describe('입출력과 읽기', () => {
  test('미이이이야하 는 글자를, 야푸 는 입력 한 글자를', () => {
    assert.equal(exec(`미이이이야하 ${encodeNumber(0xc6b0n)}`), '우');
    assert.equal(exec(lines('미이이야하 야푸', '미이이야하 야푸'), 'A'), lines('65', '-1'));
  });

  test('# 뒤와 BOM 은 읽지 않는다', () => {
    assert.equal(exec('﻿# 주석\n미이이야하 야하! # 하나\n'), '1\n');
  });
});

describe('오류', () => {
  test('모르는 말은 위치와 함께 알려준다', () => fails('\n  안녕', /\(2줄 3칸\) '안녕'... 우사기는 그런 말 안 하잖아!/));
  test('오류에는 플레이그라운드가 표시할 위치가 담긴다', () => {
    const position = (source: string) => {
      try {
        exec(source);
      } catch (err) {
        return (err as UsagiError).pos;
      }
      return undefined;
    };
    assert.deepEqual(position(lines('미이이야하 야하!', '미이이야하 푸릿 야하! 우이')), { line: 2, col: 7 });
    assert.deepEqual(position(lines('미이이야하 야하!', '  하!')), { line: 2, col: 3 });
    assert.deepEqual(position(lines('미야아아 우 야하!', '미이이야하 우-')), { line: 2, col: 7 });
  });
  test('값만 덩그러니', () => fails('야하!', '덩그러니'));
  test('닫지 않은 블록', () => fails('하! 미이이야하 야하!', "'하?'(으)로 닫아야 하는데 코드가 끝나 버렸어!"));
  test('연 적 없는 블록 끝', () => fails('하?', "연 적 없는 '하?'"));
  test('함수 끝 번호가 다르다', () => fails(lines('우라-야하! 하아!', '하아아?'), "'하아?'(으)로 닫아야 하는데 '하아아?'가 나왔네!"));
  test('닫지 않은 함수', () => fails('우라-야하! 하아! 푸루야 야하', "'하아?'(으)로 닫아야 하는데 코드가 끝나 버렸어!"));
  test('같은 글자 수의 매개변수', () => fails(lines('우라-야하! 하아! 우라 우아', '하아?'), '매개변수'));
  test('같은 곳에 같은 함수 두 번', () => fails(lines('우라-야하! 하아!', '하아?', '우라-야하! 하아!', '하아?'), '두 번'));
  test('없는 함수', () => fails('미이이야하 하아아-', "'하아아-'... 그런 함수는 없대!"));
  test('함수가 아닌 변수 부르기', () => fails(lines('미야아아 우 야하!', '미이이야하 우-'), '함수가 아니라서'));
  test('함수에 넘길 인자가 모자라면 그 호출을 가리킨다', () => {
    assert.throws(
      () => exec(lines('우라-야하! 하아! 우 우라', '하아?', '미이이야하 하아- 야하!')),
      (err: unknown) => err instanceof UsagiError && err.message.includes("'하아-'에 넘길 인자가 모자라! 매개변수는 2개인데 인자는 1개야. 마저 넘겨 보자") && err.pos?.line === 3 && err.pos.col === 7,
    );
    fails(lines('우라-야하! 하아! 우 우라', '하아?', '하! 미이이야하 하아- 야하! 하?'), "'하아-'에 넘길 인자가 모자라");
    fails(lines('우라-야하! 하아! 우', '하아?', '미이이야하 하아-', '미이이야하 야하!'), "'하아-'에 넘길 인자가 모자라! 매개변수는 1개인데 인자는 0개야. 마저 넘겨 보자");
    fails(lines('우라-야하! 하아! 우 우라', '하아?', '미이이야하 하아- 야하! 안녕'), "'안녕'... 우사기는 그런 말 안 하잖아!");
  });
  test('바인딩 패턴에는 match 패턴만 쓸 수 있다', () => {
    fails('미야아아 푸릿 야하!', "'푸릿'... 패턴에는 정수, 아톰,");
    fails('미야아아 유후 우 푸릿 우이', "'푸릿'... 패턴에는 정수, 아톰,");
    fails('미야아아 유후 우라 우아 우이', "'우아'와 글자 수가 같은 변수가 이미 있네!");
    fails('미야아아', '패턴이 와야 하는데 코드가 끝나 버렸어!');
  });
  test('패턴에 안 맞는 값은 바인딩할 수 없다', () => {
    fails('미야아아 유후 우 우라 우이', '패턴에 안 맞는 값이네... [] 말이야!');
    fails('미야아아 유후 우 유후 우라 우라라 유후 야하! 우이', '패턴에 안 맞는 값이네... [1] 말이야!');
    fails('미야아아 유후 우 우라 야하!!', "패턴에 안 맞는 값이네... 2 말이야! 어떤 값이 올지 모르면 '푸루루루루'로 나눠 보자");
  });
  test('이 다음엔 값을 받는 말', () => {
    fails('미이이야하 이 우이', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이 야푸', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이 미이이야하 야하!', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이 야하!!', "음수라면 '이야하!!'처럼 붙여 쓰면 돼");
  });
  test('이 로 만든 함수만 덩그러니', () => fails('이 푸릿', '덩그러니'));
  test('이 로 만든 함수의 오류는 그 말을 가리킨다', () => {
    assert.throws(() => exec('미이이야하 야앗 이 유후후 유후 우이 우이'), (err: unknown) => err instanceof UsagiError && err.message.includes("'유후후'... 빈 리스트에는 첫 원소가 없어") && err.pos?.col === 12);
    fails('미이이야하 야앗 이 푸릿 유후 야하! 우이', "'야앗'에 넘긴 함수는 매개변수가 1개여야 하는데 2개네!");
    fails('미이이야하 야아아앗 이 푸리리리릿 야하! 유후 야하 우이', '0으로는 나눌 수 없어');
  });
  test('익명 함수는 하! 로 본문을 연다', () => fails('미야아아 우 우라-야하! 우 푸루야 우', '본문을 열면 돼'));
  test('조건문 다음에 할 일이 없다', () => fails('푸루 야하 야하', '할 일이 없네'));
  test('0으로 나누기', () => {
    fails('미이이야하 푸리리리릿 야하! 야하', '0으로는 나눌 수 없어');
    fails('미이이야하 푸리리리리릿 야하! 야하', '0으로는 나눌 수 없어');
  });
  test('함수로 계산', () => fails(lines('우라-야하! 하아!', '하아?', '미이이야하 푸릿 하아 야하!'), "'푸릿'에는 정수가 와야 하는데 함수가 왔네!"));
  test('조건식에 값이 모자라다', () => fails('미이이야하 푸루 야하 야하 야하!', '값이 와야 하는데 코드가 끝나 버렸어!'));
  test('없는 문자', () => fails('미이이이야하 이야하!', '문자는 없대!'));
  test('빈 목록의 첫 값과 나머지', () => {
    fails('미이이야하 유후후 우이', "'유후후'... 빈 리스트에는 첫 원소가 없어");
    fails('미이이야하 유후후후 우이', "'유후후후'... 빈 리스트에는 나머지가 없어");
  });
  test('목록이 아닌 값', () => {
    fails('미이이야하 유후 야하! 야하!!', "'유후'에는 리스트가 와야 하는데 정수가 왔네!");
    fails('미이이야하 유후후 야하!', "'유후후'에는 리스트가 와야 하는데 정수가 왔네!");
    fails('미이이이이야하 야하!', "'미이이이이야하'에는 리스트가 와야 하는데 정수가 왔네!");
  });
  test('목록으로 계산', () => fails('미이이야하 푸릿 우이 야하!', "'푸릿'에는 정수가 와야 하는데 리스트가 왔네!"));
  test('함수 자리에 다른 값', () => fails('미이이야하 야앗 야하! 우이', "'야앗'에는 함수가 와야 하는데 정수가 왔네!"));
  test('넘긴 함수의 매개변수 개수', () => {
    fails('미이이야하 야앗 우라-야하! 우 우라 하! 하? 우이', "'야앗'에 넘긴 함수는 매개변수가 1개여야 하는데 2개네!");
    fails('미이이야하 야아아앗 우라-야하! 우 하! 하? 야하 우이', "'야아아앗'에 넘긴 함수는 매개변수가 2개여야 하는데 1개네!");
  });
  test('걸러 내는 함수는 정수를 돌려줘야 한다', () => fails('미이이야하 야아앗 우라-야하! 우 하! 푸루야 우이 하? 유후 야하! 우이', "'야아앗'에는 정수가 와야 하는데 리스트가 왔네!"));
  test('문자열 출력에 없는 문자', () => fails('미이이이이야하 유후 이야하! 우이', '문자는 없대!'));
  test('빈 목록만 덩그러니', () => fails('우이', '덩그러니'));
  test('매개변수가 없는 함수는 부분 적용할 수 없다', () => fails(lines('우라-야하! 하아!', '하아?', '미이이야하 후응 하아 야하!'), "'후응'에 넘긴 함수는 매개변수가 1개 이상이어야 한대!"));
  test('합성과 파이프의 함수 자리', () => {
    fails('미이이야하 후으응 야하! 야하!', "'후으응'에는 함수가 와야 하는데 정수가 왔네!");
    fails(lines('우라-야하! 하아! 우 우라', '하아?', '미이이야하 후으응 하아 하아'), "'후으응'에 넘긴 함수는 매개변수가 1개여야 하는데 2개네!");
    fails('미이이야하 후으으응 야하! 우이', "'후으으응'에는 함수가 와야 하는데 리스트가 왔네!");
  });
  test('꼬리가 아닌 깊은 재귀는 너무 깊이 들어간 호출을 가리킨다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야 야하', '푸루야 푸릿 야하! 하아- 푸리릿 우 야하!', '하아?', `미이이야하 하아- ${encodeNumber(1000000n)}`);
    assert.throws(
      () => exec(source),
      (err: unknown) => err instanceof UsagiError && err.message.includes('너무 깊이') && err.message.includes('꼬리 호출로 바꾸면 돼') && err.pos?.line === 3 && err.pos.col === 12,
    );
  });
  test('목록 함수 안의 깊은 재귀도 자리를 가리킨다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸릿 야하! 유후후 야앗 하아 유후 우 우이', '하아?', '미이이야하 하아- 야하!');
    assert.throws(() => exec(source), (err: unknown) => err instanceof UsagiError && err.message.includes('너무 깊이') && err.pos !== undefined);
  });
});

describe('인자 줄 넘김 경고', () => {
  const missing = lines('우라-야하! 하아! 우 우라', '미이이야하 우', '미이이야하 우라', '하아?', '하아- 야하!', '하아- 야하!! 야하!!!');

  test('인자가 모자라 다음 줄을 가져가면 경고하고 그대로 돈다', () => {
    const { text, warned } = warnings(missing);
    assert.equal(text, lines('2', '3', '1', '0'));
    assert.equal(warned.length, 1);
    assert.deepEqual(warned[0].pos, { line: 5, col: 1 });
    assert.equal(warned[0].message, "하아? (5줄 1칸) '하아-'가 6줄의 '하아-'까지 인자로 가져간 것 같아. 인자를 빠뜨린 게 아니라면 6줄을 더 들여 쓰면 돼");
  });

  test('더 들여 쓴 줄은 이어 쓴 인자로 본다', () => {
    const { text, warned } = warnings(lines('우라-야하! 하아! 우 우라', '푸루야 푸릿 우 우라', '하아?', '미이이야하 하아- 야하!', '  야하!!'));
    assert.equal(text, '3\n');
    assert.equal(warned.length, 0);
  });

  test('같은 줄의 인자와 여러 줄의 목록은 경고하지 않는다', () => {
    assert.equal(warnings(lines('우라-야하! 하아! 우', '푸루야 우', '하아?', '미이이야하 하아- 유후 야하!', '유후 야하!! 우이')).warned.length, 0);
    assert.equal(warnings(encodeText('우라\n야하')).warned.length, 0);
  });

  test('같은 호출은 한 번만 경고한다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 우라', '하아?', '야앗 우라-야하! 우 하! 하아- 우', '야하!! 하? 유후후후후 야하! 야하!!!');
    assert.equal(warnings(source).warned.length, 1);
  });
});

describe('더 많은 목록 함수', () => {
  const list = '유후 야하!!! 유후 야하! 유후 야하!!!!! 유후 야하!! 우이';

  test('길이, 뒤집기, 잇기', () => {
    assert.equal(exec(lines(`미야아아 우 ${list}`, '미이이야하 유후후후후후 우', '미이이야하 유후후후후후후 우', '미이이야하 유후후후후후후후 우 유후 야하!!!!!! 우이')), lines('4', '[2, 5, 1, 3]', '[3, 1, 5, 2, 6]'));
    assert.equal(exec(lines('미이이야하 유후후후후후 우이', '미이이야하 유후후후후후후 우이', '미이이야하 유후후후후후후후 우이 우이')), lines('0', '[]', '[]'));
  });

  test('앞에서 n개와 버리기는 목록이 짧으면 있는 만큼만 다룬다', () => {
    assert.equal(exec(lines(`미야아아 우 ${list}`, '미이이야하 유후후후후후후후후 야하!! 우', '미이이야하 유후후후후후후후후후 야하!! 우', '미이이야하 유후후후후후후후후 야하!!!!!!!!!! 우', '미이이야하 유후후후후후후후후후 야하!!!!!!!!!! 우', '미이이야하 유후후후후후후후후 야하 우')), lines('[3, 1]', '[5, 2]', '[3, 1, 5, 2]', '[]', '[]'));
    fails('미이이야하 유후후후후후후후후 이야하! 우이', "'유후후후후후후후후'에는 0 이상의 수가 와야 하는데 -1이 왔네!");
    fails('미이이야하 유후후후후후후후후후 이야하!! 우이', '-2가 왔네!');
  });

  test('짝 짓기는 짧은 쪽에서 멈춘다', () => {
    assert.equal(exec(`미이이야하 유후후후후후후후후후후 ${list} 유후후후후 야하! 야하!!!`), '[[3, 1], [1, 2], [5, 3]]\n');
    assert.equal(exec(`미이이야하 유후후후후후후후후후후 우이 ${list}`), '[]\n');
  });

  test('펼쳐 잇기는 함수가 돌려준 목록을 잇는다', () => {
    assert.equal(exec('미이이야하 야아아아앗 우라-야하! 우 하! 푸루야 유후후후후 야하! 우 하? 유후후후후 야하! 야하!!!'), '[1, 1, 2, 1, 2, 3]\n');
    fails('미이이야하 야아아아앗 이 유후후후후후 유후 우이 우이', "'야아아아앗'에 넘긴 함수는 리스트를 반환해야 하는데 정수가 나왔네!");
  });

  test('하나라도와 모두는 1과 0을 돌려주고, 0이 아니면 참으로 본다', () => {
    const odd = '우라-야하! 우 하! 푸루야 푸리리리리릿 우 야하!! 하?';
    assert.equal(exec(lines(`미야아아 우 ${list}`, `미이이야하 야아아아아앗 ${odd} 우`, `미이이야하 야아아아아아앗 ${odd} 우`, `미이이야하 야아아아아아앗 ${odd} 유후후후후 야하! 야하!`, `미이이야하 야아아아아앗 ${odd} 우이`, `미이이야하 야아아아아아앗 ${odd} 우이`)), lines('1', '0', '1', '0', '1'));
  });

  test('답이 정해지면 나머지 값은 보지 않는다', () => {
    const divides = '우라-야하! 우 하! 푸루야 푸리리리릿 야하!!!!!!!!!! 우 하?';
    assert.equal(exec(`미이이야하 야아아아아앗 ${divides} 유후 야하!!!!! 유후 야하 우이`), '1\n');
    assert.equal(exec(`미이이야하 야아아아아아아앗 ${divides} 유후 야하!!!!! 유후 야하 우이`), '[5]\n');
  });

  test('찾기는 찾은 값 하나의 목록이나 빈 목록을 돌려준다', () => {
    assert.equal(exec(lines(`미야아아 우 ${list}`, '미이이야하 야아아아아아아앗 후응 이 푸루루 야하!! 우', '미이이야하 야아아아아아아앗 후응 이 푸루루 야하!!!!!!!!!! 우')), lines('[3]', '[]'));
  });

  test('정렬은 앞에 와야 하면 1을 돌려주는 함수를 받는다', () => {
    assert.equal(exec(lines(`미야아아 우 ${list}`, '미이이야하 야아아아아아아아앗 이 푸루루 우', '미이이야하 야아아아아아아아앗 이 푸루루루 우', '미이이야하 우', '미이이야하 야아아아아아아아앗 이 푸루루 우이')), lines('[1, 2, 3, 5]', '[5, 3, 2, 1]', '[3, 1, 5, 2]', '[]'));
  });

  test('정렬은 같은 값의 순서를 지킨다', () => {
    const byHead = '우라-야하! 우 우라 하! 푸루야 푸루루 유후후 우 유후후 우라 야하! 야하 하?';
    const pairs = '유후 유후 야하! 유후 야하! 우이 유후 유후 야하 유후 야하!! 우이 유후 유후 야하! 유후 야하!!! 우이 우이';
    assert.equal(exec(`미이이야하 야아아아아아아아앗 ${byHead} ${pairs}`), '[[0, 2], [1, 1], [1, 3]]\n');
  });

  test('정렬에 넘긴 함수를 확인한다', () => {
    fails(`미이이야하 야아아아아아아아앗 이 유후후 ${list}`, "'야아아아아아아아앗'에 넘긴 함수는 매개변수가 2개여야 하는데 1개네!");
    fails(`미이이야하 야아아아아아아아앗 이 푸리릿 ${list}`, "'야아아아아아아아앗'에 넘긴 함수는 1이나 0을 반환해야 하는데 -2가 나왔네!");
    fails(`미이이야하 야아아아아아아아앗 우라-야하! 우 우라 하! 푸루야 우이 하? ${list}`, '1이나 0을 반환해야 하는데 리스트가 나왔네!');
  });

  test('글에도 그대로 쓴다', () => {
    assert.equal(exec(`미이이이이야하 유후후후후후후 ${encodeList('우라!')}`), '!라우');
    assert.equal(exec(`미이이야하 유후후후후후 ${encodeList('🐰우라')}`), '3\n');
  });

  test('새 말도 함수 값이 된다', () => {
    assert.equal(exec('미이이야하 야앗 이 유후후후후후 유후 우이 유후 유후 야하! 우이 우이'), '[0, 1]\n');
    assert.equal(exec(`미이이야하 야아아앗 이 유후후후후후후후 우이 유후 ${list} 유후 ${list} 우이`), '[3, 1, 5, 2, 3, 1, 5, 2]\n');
  });

  test('긴 목록도 깊이 한도 없이 다룬다', () => {
    const range = `유후후후후 야하! ${encodeNumber(100000n)}`;
    assert.equal(exec(`미이이야하 유후후후후후 유후후후후후후 ${range}`), '100000\n');
    assert.equal(exec(`미이이야하 유후후 야아아아아아아아앗 이 푸루루루 ${range}`), '100000\n');
  });
});

describe('인자 순서 뒤집기', () => {
  test('앞의 두 매개변수를 바꾼 함수를 만든다', () => {
    assert.equal(exec(lines('미야아아 우 후으으으응 이 푸리릿', '미이이야하 우- 야하! 야하!!!!!!!!!!', '미이이야하 우', '미이이야하 야앗 후응 우 야하! 유후후후후 야하!!!! 야하!!!!!!')), lines('9', '후으으으응', '[3, 4, 5]'));
  });

  test('접기와 함께 쓰면 목록을 뒤집는다', () => {
    assert.equal(exec('미이이야하 야아아앗 후으으으응 이 유후 우이 유후후후후 야하! 야하!!!!'), '[4, 3, 2, 1]\n');
  });

  test('매개변수가 셋이면 셋째는 그대로 둔다', () => {
    const source = lines('우라-야하! 하아! 우 우라 우라라', '푸루야 유후 우 유후 우라 유후 우라라 우이', '하아?', '미야아아 우 후으으으응 하아', '미이이야하 우- 야하! 야하!! 야하!!!');
    assert.equal(exec(source), '[2, 1, 3]\n');
  });

  test('매개변수가 둘 이상인 함수만 받는다', () => {
    fails('미이이야하 후으으으응 이 유후후', "'후으으으응'에 넘긴 함수는 매개변수가 2개 이상이어야 한대!");
    fails('미이이야하 후으으으응 야하!', "'후으으으응'에는 함수가 와야 하는데 정수가 왔네!");
  });
});

describe('버린 값 경고', () => {
  const forgot = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야 우이', '유후 우 우이', '하아?', '', '미이이야하 하아- 야하', '미이이야하 하아- 야하!!!');

  test('값만 만드는 말이 문장 자리에 오면 경고하고 그대로 돈다', () => {
    const { text, warned } = warnings(forgot);
    assert.equal(text, lines('[]', '0'));
    assert.equal(warned.length, 1);
    assert.deepEqual(warned[0].pos, { line: 3, col: 1 });
    assert.equal(warned[0].message, "하아? (3줄 1칸) 결과를 아무도 안 쓰는 것 같아. '유후' 말이야! 반환하려면 앞에 '푸루야'를, 출력하려면 '미이이야하'를 붙이면 돼");
  });

  test('고르지 않은 분기 안에서도 경고한다', () => {
    const { text, warned } = warnings(lines('푸루 야하 야하! 푸릿 야하! 야하!', '미이이야하 야하!'));
    assert.equal(text, '1\n');
    assert.equal(warned.length, 1);
  });

  test('함수를 부르는 말과 입력은 경고하지 않는다', () => {
    const source = lines('야앗 우라-야하! 우 하! 미이이야하 우 하? 유후후후후 야하! 야하!!', '후으으응 야하!!! 우라-야하! 우 하! 미이이야하 우 하?', '야푸', '미이이야하 야푸');
    const { text, warned } = warnings(source);
    assert.equal(text, lines('1', '2', '3', '-1'));
    assert.equal(warned.length, 0);
  });

  test('같은 자리는 한 번만 경고한다', () => {
    const source = lines('우라-야하! 하아! 우', '푸리리릿 우 우', '하아?', '하아- 야하!', '하아- 야하!!');
    assert.equal(warnings(source).warned.length, 1);
  });
});

describe('아톰', () => {
  test('라 개수로 구분하고 이름 그대로 출력한다', () => {
    assert.equal(exec(lines('미이이야하 우랏', '미이이야하 우아랏', '미이이야하 유후 우라라랏 유후 야하!!! 우이')), lines('우랏', '우라랏', '[우라라랏, 3]'));
  });

  test('푸루로 같은지 비교한다', () => {
    assert.equal(exec(lines('미이이야하 푸루 우랏 우랏 야하! 야하', '미이이야하 푸루 우랏 우라랏 야하! 야하', '미이이야하 푸루 우랏 야하! 야하! 야하')), lines('1', '0', '0'));
  });

  test('계산과 크기 비교에는 쓸 수 없다', () => {
    fails('미이이야하 푸릿 우랏 야하!', "'푸릿'에는 정수가 와야 하는데 아톰이 왔네!");
    fails('미이이야하 푸루루 우랏 야하! 야하! 야하', '아톰이 왔네!');
  });
});

describe('타입 판별', () => {
  test('정수, 리스트, 아톰, 함수인지 1과 0으로 알려 준다', () => {
    const values = '유후 야하!! 유후 우이 유후 우랏 유후 이 푸릿 우이';
    assert.equal(exec(lines(`미이이야하 야앗 이 야하? ${values}`, `미이이야하 야앗 이 우이? ${values}`, `미이이야하 야앗 이 우랏? ${values}`, `미이이야하 야앗 이 후응? ${values}`)), lines('[1, 0, 0, 0]', '[0, 1, 0, 0]', '[0, 0, 1, 0]', '[0, 0, 0, 1]'));
  });
});

describe('match', () => {
  const length = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  우이 야하', '  유후 야 우라 푸릿 야하! 하아- 우라', '하?', '하아?');

  test('위에서부터 처음 맞는 분기를 고른다', () => {
    assert.equal(exec(length + '미이이야하 하아- 유후후후후 야하! 야하!!!!!!!!!!\n'), '10\n');
  });

  test('정수, 아톰, 변수, 와일드카드 패턴', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  야하 우랏', '  유후 우라랏 유후 우라 우이 우라', '  야 우라라랏', '하?', '하아?', '미이이야하 하아- 야하', '미이이야하 하아- 유후 우라랏 유후 야하!!! 우이', '미이이야하 하아- 야하!!');
    assert.equal(exec(source), lines('우랏', '3', '우라라랏'));
  });

  test('결과를 값으로 돌려주는 Result 관례', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루 우 야하 유후 우라랏 유후 야하 우이 유후 우랏 유후 푸리리리릿 야하!!!!!!!!!! 우 우이', '하아?', '우라-야하! 하아아! 우', '푸루야 푸루루루루 우 하!', '  유후 우랏 유후 우라 우이 우라', '  유후 우라랏 야 야하', '하?', '하아아?', '미이이야하 하아아- 하아- 야하!!', '미이이야하 하아아- 하아- 야하');
    assert.equal(exec(source), lines('5', '0'));
  });

  test('푸루야 바로 뒤의 match는 꼬리 호출이다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 푸루루루루 우 하!', '  야하 우라', '  야 하아- 푸리릿 우 야하! 푸릿 우라 우', '하?', '하아?', `미이이야하 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '5000050000\n');
  });

  test('여러 줄에 걸친 결과는 더 들여 쓴다', () => {
    const source = lines('미이이야하 푸루루루루 야하! 하!', '  야하!', '    푸릿 야하!', '      야하!!', '  야 야하', '하?');
    assert.equal(exec(source), '3\n');
  });

  test('고르지 않은 조건식 안의 match는 평가하지 않는다', () => {
    assert.equal(exec(lines('미이이야하 푸루 야하 야하! 푸루루루루 야하 하!', '  야하! 야하', '하? 야하!!!')), '3\n');
  });

  test('맞는 분기가 없으면 그 match를 가리킨다', () => {
    assert.throws(() => exec(lines('미이이야하 푸루루루루 유후 야하! 우이 하!', '  우이 야하', '하?')), (err: unknown) => err instanceof UsagiError && err.message === "하아? 하아? (1줄 7칸) 맞는 분기가 없네... [1] 말이야! 마지막 분기를 '야'로 두면 돼");
  });

  test('분기는 하! 다음 줄부터 한 줄에 하나씩 쓴다', () => {
    fails('미이이야하 푸루루루루 야하 하! 야하 야하! 하?', "분기는 '하!' 다음 줄부터 한 줄에 하나씩 써 보자");
    fails(lines('미이이야하 푸루루루루 야하 하!', '  야하 야하! 야 야하', '하?'), '분기 하나에 값이 더 있네!');
    fails(lines('미이이야하 푸루루루루 야하 하!', '  야하', '하?'), '분기에 결과가 없네!');
    fails('미이이야하 푸루루루루 야하 하!\n하?', '분기가 하나도 없네!');
    fails('미이이야하 푸루루루루 야하 야하!', "'푸루루루루' 다음엔 값 하나와 '하!' … '하?' 블록이 와야 한대!");
  });

  test('패턴에 쓸 수 없는 말', () => {
    fails(lines('미이이야하 푸루루루루 야하 하!', '  푸릿 야하!', '하?'), "'푸릿'... 패턴에는 정수, 아톰,");
    fails(lines('미이이야하 푸루루루루 야하 하!', '  유후 우라 우아 야하!', '하?'), "'우아'와 글자 수가 같은 변수가 이미 있네!");
  });
});

describe('아톰 생성자', () => {
  test('우랏- 값 은 [우랏, 값]을 만든다', () => {
    assert.equal(exec('미이이야하 우랏- 야하!!!'), '[우랏, 3]\n');
    assert.equal(exec('미이이야하 우라랏- 우랏- 우이'), '[우라랏, [우랏, []]]\n');
    assert.equal(exec('미이이야하 푸루 우아랏- 야하! 유후 우라랏 유후 야하! 우이 야하! 야하'), '1\n');
  });

  test('패턴에서는 원소가 두 개이고 앞이 그 아톰인 리스트에 맞는다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  우랏- 우라 우라', '  우라랏- 우라랏- 우라 푸리리릿 우라 야하!!', '  야 야하', '하?', '하아?');
    assert.equal(exec(source + lines('미이이야하 하아- 우랏- 야하!!!!!', '미이이야하 하아- 우라랏- 우라랏- 야하!!!', '미이이야하 하아- 유후 우랏 유후 야하! 유후 야하!! 우이', '미이이야하 하아- 우라랏- 우랏- 야하!')), lines('5', '6', '0', '0'));
  });

  test('바인딩 패턴에도 쓴다', () => {
    assert.equal(exec(lines('미야아아 우랏- 유후 우 우라 우랏- 유후 야하! 유후 야하!! 우이', '미이이야하 우', '미이이야하 우라')), lines('1', '[2]'));
    fails('미야아아 우랏- 우 우라랏- 야하', '패턴에 안 맞는 값이네... [우라랏, 0] 말이야!');
  });

  test('이 우랏- 는 함수 값이 된다', () => {
    assert.equal(exec('미이이야하 야앗 이 우랏- 유후 야하! 유후 야하!! 우이'), '[[우랏, 1], [우랏, 2]]\n');
    assert.equal(exec('미이이야하 이 우아랏-'), '우라랏-\n');
    assert.equal(exec('미이이야하 푸루 이 우라랏- 이 우아랏- 야하! 야하'), '1\n');
    assert.equal(exec(lines('미야아아 우 후응 이 우랏- 야하!', '미이이야하 우-')), '[우랏, 1]\n');
  });

  test('문으로 쓰면 경고한다', () => {
    assert.equal(warnings('우랏- 야하!').warned.length, 1);
  });

  test('생성자 다음에 값이 없으면 오류', () => {
    fails('미이이야하 우랏-', '값이 와야 하는데 코드가 끝나 버렸어!');
  });
});

describe('match 가드', () => {
  const insert = lines(
    '우라-야하! 하아! 우 우라',
    '푸루야 푸루루루루 우라 하!',
    '  유후 우라라 우라라라 야? 푸루루루 우 우라라 유후 우라라 하아- 우 우라라라',
    '  야 유후 우 우라',
    '하?',
    '하아?',
  );

  test('가드가 참일 때만 그 분기를 고르고, 거짓이면 다음 분기로 넘어간다', () => {
    assert.equal(exec(insert + '미이이야하 야아아앗 후으으으응 하아 우이 유후 야하!!! 유후 야하! 유후 야하!! 우이\n'), '[1, 2, 3]\n');
  });

  test('비교 연산자를 이어 쓰면 OR이고, 패턴에서 바인딩한 변수를 쓴다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  우라 야? 푸루루 우라 야하 우랏', '  우라 야? 푸루 푸루루루 우라 야하!! 우라랏', '  야 우라라랏', '하?', '하아?');
    assert.equal(exec(source + '미이이야하 야앗 하아 유후 이야하! 유후 야하! 유후 야하!! 유후 야하!!! 우이\n'), '[우랏, 우라라랏, 우라랏, 우라랏]\n');
  });

  test('꼬리 위치의 가드 분기도 스택을 쓰지 않는다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루야 푸루루루루 우 하!', '  우라라 야? 푸루루루 우라라 야하 하아- 푸리릿 우 야하! 푸릿 우라 야하!', '  야 우라', '하?', '하아?', `미이이야하 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(exec(source), '100000\n');
  });

  test('맞는 분기가 없으면 오류', () => {
    fails(lines('미이이야하 푸루루루루 야하!!! 하!', '  우 야? 푸루루 우 야하!! 우', '하?'), '맞는 분기가 없네... 3 말이야!');
  });

  test('가드 다음엔 비교 연산자가 와야 한다', () => {
    fails(lines('미이이야하 푸루루루루 야하!! 하!', '  우 야? 야하! 우', '하?'), "하아? 하아? (2줄 5칸) '야?' 다음엔 비교 연산자와 두 값이 와야 한대!");
  });

  test('가드는 match 분기 밖에서 쓸 수 없다', () => {
    fails('야? 푸루 야하 야하', "(1줄 1칸) '야?'는 match 분기에서 패턴 다음에만 쓸 수 있대!");
    fails('미이이야하 야?', "(1줄 7칸) '야?'는 match 분기에서 패턴 다음에만 쓸 수 있대!");
    fails('미야아아 우 야? 푸루 야하 야하', "'야?'는 match 분기에서 패턴 다음에만 쓸 수 있대!");
  });
});

describe('모듈', () => {
  const tools = lines('우라-야하! 하아! 우', '푸루야 푸리리릿 우 우', '하아?', '', '푸루야 유후 하아 유후 야하!!! 우이');

  test('아톰 이름의 파일이 반환한 값을 돌려준다', () => {
    const source = lines('미야아아 유후 우 유후 우라 우이 야푸푸푸푸푸 우라랏', '미이이야하 우- 야하!!!!', '미이이야하 우라');
    assert.equal(project(source, { '우라랏.yaha': tools }).text, lines('16', '3'));
  });

  test('글자 수가 같은 아톰은 같은 파일을 연다', () => {
    assert.equal(project('미이이야하 유후후후 야푸푸푸푸푸 우아랏\n', { '우라랏.yaha': tools }).text, '[3]\n');
  });

  test('처음 불러올 때 한 번만 실행한다', () => {
    const source = lines('미야아아 우 야푸푸푸푸푸 우랏', '미야아아 우라 야푸푸푸푸푸 우랏', '미이이야하 푸루 우 우라 야하! 야하');
    assert.equal(project(source, { '우랏.yaha': lines('미이이야하 야하!!!!!!!', '푸루야 이 푸릿') }).text, lines('7', '1'));
  });

  test('모듈은 불러온 쪽의 변수와 함수를 보지 못한다', () => {
    projectFails(lines('미야아아 우 야하!', '미이이야하 야푸푸푸푸푸 우랏'), { '우랏.yaha': '푸루야 우\n' }, "(우랏.yaha 1줄 5칸) '우'... 처음 보는 변수래!");
    projectFails(lines('우라-야하! 하아! 우', '푸루야 우', '하아?', '미이이야하 야푸푸푸푸푸 우랏'), { '우랏.yaha': '푸루야 하아\n' }, "(우랏.yaha 1줄 5칸) '하아'... 그런 함수는 없대!");
  });

  test('반환하지 않으면 0이고, 맨 위의 꼬리 호출도 값이 된다', () => {
    assert.equal(project('미이이야하 야푸푸푸푸푸 우랏\n', { '우랏.yaha': '미야아아 우 야하!\n' }).text, '0\n');
    const loop = lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 야하 우라 하아- 푸리릿 우 야하! 푸릿 우라 야하!', '하아?', `푸루야 하아- ${encodeNumber(100000n)} 야하`);
    assert.equal(project('미이이야하 야푸푸푸푸푸 우랏\n', { '우랏.yaha': loop }).text, '100000\n');
  });

  test('이 야푸푸푸푸푸 는 함수 값이 된다', () => {
    const files = { '우랏.yaha': '푸루야 야하!\n', '우라랏.yaha': '푸루야 야하!!\n' };
    assert.equal(project('미이이야하 야앗 이 야푸푸푸푸푸 유후 우랏 유후 우라랏 우이\n', files).text, '[1, 2]\n');
  });

  test('문으로 써도 경고하지 않는다', () => {
    const { text, warned } = project('야푸푸푸푸푸 우랏\n', { '우랏.yaha': '미이이야하 야하!\n' });
    assert.equal(text, '1\n');
    assert.deepEqual(warned, []);
  });

  test('모듈 안의 오류와 경고에는 파일 이름이 붙는다', () => {
    const source = lines('미야아아 우 야푸푸푸푸푸 우랏', '미이이야하 우- 야하!');
    const module = lines('푸릿 야하 야하', '우라-야하! 하아! 우', '푸루야 유후후 우', '하아?', '푸루야 하아');
    assert.throws(
      () => project(source, { '우랏.yaha': module }),
      (err: unknown) => err instanceof UsagiError && err.message.startsWith("하아? 하아? (우랏.yaha 3줄 5칸) '유후후'에는") && err.pos?.file === '우랏.yaha',
    );
    const { warned } = project('미이이야하 야푸푸푸푸푸 우랏\n', { '우랏.yaha': '푸릿 야하 야하\n' });
    assert.ok(warned[0].message.startsWith('하아? (우랏.yaha 1줄 1칸) 결과를 아무도 안 쓰는 것 같아'), warned[0].message);
    assert.equal(warned[0].pos.file, '우랏.yaha');
  });

  test('모듈 이름은 아톰이나 표준 모듈 번호여야 한다', () => {
    fails('미이이야하 야푸푸푸푸푸 우이', "(1줄 7칸) '야푸푸푸푸푸'에는 모듈 이름인 아톰이나 모듈 번호가 와야 하는데 리스트가 왔네!");
  });

  test('파일이 없으면 오류', () => {
    fails('미이이야하 야푸푸푸푸푸 우랏', "(1줄 7칸) '우랏.yaha' 파일이 없대! 실행한 파일과 같은 폴더에 두면 돼");
    assert.throws(() => project('야푸푸푸푸푸 우랏\n', {}, '탭을 더하면 돼'), (err: unknown) => err instanceof UsagiError && err.message.endsWith("'우랏.yaha' 파일이 없대! 탭을 더하면 돼"));
  });

  test('서로 불러오면 오류', () => {
    projectFails('야푸푸푸푸푸 우랏\n', { '우랏.yaha': '푸루야 야푸푸푸푸푸 우라랏\n', '우라랏.yaha': '푸루야 야푸푸푸푸푸 우랏\n' }, '(우라랏.yaha 1줄 5칸) 모듈을 불러오는 순서가 돌고 있대! 우랏 → 우라랏 → 우랏 말이야!');
    projectFails('야푸푸푸푸푸 우랏\n', { '우랏.yaha': '푸루야 야푸푸푸푸푸 우랏\n' }, '모듈을 불러오는 순서가 돌고 있대! 우랏 → 우랏 말이야!');
  });
});

describe('입출력', () => {
  test('야푸푸 는 한 줄을 [줄]로 읽고 입력이 끝나면 우이', () => {
    const source = lines('미이이야하 야푸푸', '미이이야하 야푸푸', '미이이야하 야푸푸', '미이이야하 야푸푸');
    assert.equal(exec(source, 'ab\n\nc'), lines('[[97, 98]]', '[[]]', '[[99]]', '[]'));
  });

  test('줄 끝의 \r\n 은 떼고 읽는다', () => {
    assert.equal(exec('미이이야하 야푸푸푸', 'a\r\nb\r\n'), '[[97], [98]]\n');
    assert.equal(exec('미이이야하 야푸푸', 'a\r'), '[[97]]\n');
  });

  test('야푸푸푸 는 남은 줄 전체를 읽고 야푸 와 이어서 읽는다', () => {
    assert.equal(exec(lines('미이이야하 야푸', '미이이야하 야푸푸푸', '미이이야하 야푸'), 'xa\nb\n'), lines('120', '[[97], [98]]', '-1'));
    assert.equal(exec('미이이야하 야푸푸푸', ''), '[]\n');
    assert.equal(exec('미이이야하 야푸푸푸', '\n'), '[[]]\n');
  });

  test('야푸푸푸푸 는 명령줄 인자를 문자열 리스트로 반환한다', () => {
    assert.equal(exec('미이이야하 야푸푸푸푸', '', ['가', 'b c']), '[[44032], [98, 32, 99]]\n');
    assert.equal(exec('미이이야하 야푸푸푸푸'), '[]\n');
  });

  test('미이야하 는 미이이야하 가 출력할 문자열을 반환한다', () => {
    assert.equal(exec('미이이이이야하 미이야하 이야하!!!'), '-3');
    assert.equal(exec('미이이이이야하 미이야하 유후 우랏 유후 우이 우이'), '[우랏, []]');
    assert.equal(exec('미이이이이야하 미이야하 이 푸릿'), '푸릿');
    assert.equal(exec('미이이야하 야푸야하 미이야하 이야하!!!!!!!'), '[-7]\n');
  });

  test('야푸야하 는 정수를 [정수]로, 아니면 우이 로 반환한다', () => {
    const parse = (text: string) => exec(`미이이야하 야푸야하 ${encodeList(text)}`);
    assert.equal(parse('42'), '[42]\n');
    assert.equal(parse('-7'), '[-7]\n');
    assert.equal(parse('+5'), '[5]\n');
    assert.equal(parse('007'), '[7]\n');
    assert.equal(parse('123456789012345678901234567890'), '[123456789012345678901234567890]\n');
    for (const text of ['', '-', '1 2', ' 1', 'x', '1_000', '0x1f', '--1', '１']) assert.equal(parse(text), '[]\n', text);
    assert.equal(exec('미이이야하 야푸야하 유후 우랏 우이'), '[]\n');
    fails('미이이야하 야푸야하 야하!', "'야푸야하'에는 리스트가 와야 하는데 정수가 왔네!");
  });

  test('유후후후후후후후후후후후 는 구분값으로 리스트를 나눈다', () => {
    assert.equal(exec(`미이이야하 유후후후후후후후후후후후 야하! 유후 야하!! 유후 야하! 유후 야하!!! 유후 야하!!!! 우이`), '[[2], [3, 4]]\n');
    assert.equal(exec(`미이이야하 유후후후후후후후후후후후 야하! 유후 야하! 유후 야하! 우이`), '[[], [], []]\n');
    assert.equal(exec(`미이이야하 유후후후후후후후후후후후 야하! 우이`), '[[]]\n');
    assert.equal(exec(`미이이야하 유후후후후후후후후후후후 우이 야푸푸푸`, '1\n2\n\n3\n'), '[[[49], [50]], [[51]]]\n');
    fails(`미이이야하 유후후후후후후후후후후후 야하! 야하!`, "'유후후후후후후후후후후후'에는 리스트가 와야 하는데 정수가 왔네!");
  });

  test('유후후후후후후후후후후후후 는 구분 리스트를 사이에 넣어 잇는다', () => {
    assert.equal(exec(`미이이이이야하 유후후후후후후후후후후후후 ${encodeList(', ')} 유후 ${encodeList('a')} 유후 ${encodeList('bc')} 우이`), 'a, bc');
    assert.equal(exec(`미이이야하 유후후후후후후후후후후후후 유후 야하! 우이 우이`), '[]\n');
    assert.equal(exec(`미이이이이야하 유후후후후후후후후후후후후 ${encodeList(' ')} 유후후후후후후후후후후후 야하!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!! ${encodeList(' a  b ')}`), ' a  b ');
    fails(`미이이야하 유후후후후후후후후후후후후 우이 유후 야하! 우이`, "'유후후후후후후후후후후후후'로 이을 원소는 리스트여야 하는데 정수가 있네!");
    fails(`미이이야하 유후후후후후후후후후후후후 야하! 우이`, "'유후후후후후후후후후후후후'에는 리스트가 와야 하는데 정수가 왔네!");
  });

  test('미이이이이이야하 는 문자열 뒤에 줄바꿈을 붙인다', () => {
    assert.equal(exec(`미이이이이이야하 ${encodeList('우라')}\n미이이이이이야하 우이`), '우라\n\n');
  });

  test('A+B 를 읽어서 더한다', () => {
    const source = lines(
      '미야아아 유후 우 야 야푸푸',
      '미야아아 유후 우라 유후 우라라 야 유후후후후후후후후후후후 야하!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!! 우',
      '미야아아 유후 우라라라 야 야푸야하 우라',
      '미야아아 유후 우라라라라 야 야푸야하 우라라',
      '미이이야하 푸릿 우라라라 우라라라라',
    );
    assert.equal(exec(source, '3 4\n'), '7\n');
    assert.equal(exec('미이이야하 야아아앗 이 푸릿 야하 야아아아앗 이 야푸야하 야푸푸푸', '1\nx\n-20\n+5\r\n'), '-14\n');
  });
});

describe('중단과 확인', () => {
  test('푸루야! 는 메시지를 남기고 멈춘다', () => {
    fails(`미이이야하 야하!\n미이이야하 푸루야! ${encodeList('그만')}`, '하아? 하아? (2줄 7칸) 여기서 멈추래! 그만');
    fails('푸루야! 우이', /\(1줄 1칸\) 여기서 멈추래!$/);
    fails('푸루야! 야하!', "'푸루야!'에는 리스트가 와야 하는데 정수가 왔네!");
  });

  test('푸루야! 는 값 자리에 쓰고, 고르지 않은 쪽에서는 멈추지 않는다', () => {
    assert.equal(exec('미이이야하 푸루 야하 야하 야하!!! 푸루야! 우이'), '3\n');
    const source = lines('우라-야하! 하아! 우', '푸루야 푸루루루루 우 하!', '  야하 야하!', '  야 푸루야! 우이', '하?', '하아?', '미이이야하 하아- 야하');
    assert.equal(exec(source), '1\n');
    fails(source.replace('하아- 야하\n', '하아- 야하!\n'), '(4줄 5칸) 여기서 멈추래!');
    assert.equal(exec('미이이야하 야앗 이 푸루야! 우이'), '[]\n');
  });

  test('푸루! 는 두 값이 같으면 지나가고 다르면 멈춘다', () => {
    assert.equal(exec(lines('푸루! 푸릿 야하! 야하! 야하!!', '푸루! 유후 우랏 우이 유후 우랏 우이', '미이이야하 야하!')), '1\n');
    fails('푸루! 유후 야하!! 우이 유후 야하! 우이', '하아? 하아? (1줄 1칸) 확인해 보니 달라! 나와야 하는 값은 [1], 나온 값은 [2] 말이야!');
    assert.equal(exec(lines('푸루 야하 야하!', '  푸루! 야하 야하!', '미이이야하 야하!')), '1\n');
  });

  test('바인딩 패턴에 야, 정수, 아톰, 우이 를 쓸 수 있다', () => {
    assert.equal(exec(lines('미야아아 야 야푸푸', '미야아아 유후 유후 야 우 야 야푸푸', '미이이야하 우'), 'a\nbc\n'), '[99]\n');
    assert.equal(exec(lines('미야아아 유후 우랏 유후 우 우이 유후 우랏 유후 야하!!! 우이', '미이이야하 우')), '3\n');
    assert.equal(exec(lines('미야아아 유후 야하! 우 유후 야하! 우이', '미이이야하 우')), '[]\n');
    fails('미야아아 유후 우랏 유후 우 우이 유후 우라랏 유후 야하!!!!! 우이', '패턴에 안 맞는 값이네... [우라랏, 5] 말이야!');
  });
});

describe('호출 경로', () => {
  const divide = lines('우라-야하! 하아! 우', '푸루야 푸리리리릿 야하!!!!!!!!!!!! 우', '하아?');

  function traced(source: string, files: Record<string, string> = {}): string {
    try {
      project(source, files);
    } catch (err) {
      if (err instanceof UsagiError) return explain(err);
      throw err;
    }
    assert.fail('오류가 나야 한다');
  }

  test('함수 밖에서 난 오류에는 경로가 없다', () => {
    assert.equal(traced('미이이야하 유후후 우이\n'), "하아? 하아? (1줄 7칸) '유후후'... 빈 리스트에는 첫 원소가 없어!");
  });

  test('모듈 함수를 부른 자리를 알려 준다', () => {
    const source = lines('미야아아 우 야푸푸푸푸푸 우랏', '미이이야하 우- 야하!!!', '미이이야하 우- 야하');
    assert.equal(
      traced(source, { '우랏.yaha': divide + '푸루야 하아\n' }),
      ['하아? 하아? (우랏.yaha 2줄 5칸) 0으로 나누라는 거야!? 0으로는 나눌 수 없어', "  (3줄 7칸) '우-'에서 불렀어"].join('\n'),
    );
  });

  test('리스트 함수가 부른 자리를 알려 준다', () => {
    assert.equal(
      traced(divide + '미이이야하 야앗 하아 유후후후후 이야하! 야하!\n'),
      ['하아? 하아? (2줄 5칸) 0으로 나누라는 거야!? 0으로는 나눌 수 없어', "  (4줄 7칸) '야앗'에서 불렀어"].join('\n'),
    );
  });

  test('같은 자리에서 되풀이한 호출은 한 줄로 줄인다', () => {
    const sum = lines('우라-야하! 하아! 우', '푸루 우 야하 푸루야 야하', '푸루야 푸릿 우 하아- 푸리릿 우 야하!', '하아?');
    assert.deepEqual(traced(sum + `미이이야하 하아- ${encodeNumber(500000n)}\n`).split('\n').slice(1), ["  (3줄 10칸) '하아-'에서 49만 9999번 불렀어", "  (5줄 7칸) '하아-'에서 불렀어"]);
  });

  test('10줄이 넘으면 안쪽 8줄과 바깥쪽 2줄만 보여 준다', () => {
    const source = lines(
      '우라-야하! 하아! 우',
      '푸루 우 야하 푸루야 유후후 우이',
      '푸루야 푸릿 야하! 하아아- 푸리릿 우 야하!',
      '하아?',
      '우라-야하! 하아아! 우',
      '푸루야 푸릿 야하! 하아- 우',
      '하아아?',
      '',
      `미이이야하 하아- ${encodeNumber(20n)}`,
    );
    const steps = traced(source).split('\n').slice(1);
    assert.equal(steps.length, 11);
    assert.deepEqual(steps.slice(0, 2), ["  (6줄 12칸) '하아-'에서 불렀어", "  (3줄 12칸) '하아아-'에서 불렀어"]);
    assert.deepEqual(steps.slice(8), ['  … 가운데 31줄은 줄였어', "  (3줄 12칸) '하아아-'에서 불렀어", "  (9줄 7칸) '하아-'에서 불렀어"]);
  });

  test('꼬리 호출로 넘어간 함수는 처음 부른 자리로 나온다', () => {
    const source = lines('우라-야하! 하아! 우 우라', '푸루 우 야하 푸루야 유후후 우이', '푸루야 하아- 푸리릿 우 야하! 우라', '하아?', '', '미이이야하 하아- 야하!!! 야하');
    assert.deepEqual(traced(source).split('\n').slice(1), ["  (6줄 7칸) '하아-'에서 불렀어"]);
  });

  test('합성한 함수는 한 번 부른 것으로 센다', () => {
    assert.deepEqual(traced(divide + '미야아아 우 후으응 하아 하아\n미이이야하 우- 야하\n').split('\n').slice(1), ["  (5줄 7칸) '우-'에서 불렀어"]);
  });

  test('합성한 함수로 재귀하다 깊이 멈춰도 위치가 남는다', () => {
    const source = lines('우라-야하! 하아! 우', '미야아아 우라 후으응 하아 이 유후후', '푸루야 푸릿 야하! 우라- 우', '하아?', '미이이야하 하아- 야하');
    const [message, inner, outer, ...rest] = traced(source).split('\n');
    assert.match(message, /^하아\? 하아\? \(3줄 12칸\) 너무 깊이 들어갔어~/);
    assert.match(inner, /^ {2}\(3줄 12칸\) '우라-'에서 24만 9999번 불렀어$/);
    assert.equal(outer, "  (5줄 7칸) '하아-'에서 불렀어");
    assert.deepEqual(rest, []);
  });

  test('모듈을 불러오다 난 오류는 불러온 자리를 알려 준다', () => {
    assert.equal(
      traced('미야아아 야 야푸푸푸푸푸 우랏\n', { '우랏.yaha': '미이이야하 유후후 우이\n' }),
      ["하아? 하아? (우랏.yaha 1줄 7칸) '유후후'... 빈 리스트에는 첫 원소가 없어!", "  (1줄 8칸) '야푸푸푸푸푸'에서 불러왔어"].join('\n'),
    );
  });

  test('세션은 실행마다 경로를 새로 센다', () => {
    const session = new Session(io('').io);
    session.run(divide);
    assert.throws(() => session.run('미이이야하 하아- 야하\n'), (err: unknown) => err instanceof UsagiError && err.trace.length === 1);
    assert.throws(() => session.run('미이이야하 유후후 우이\n'), (err: unknown) => err instanceof UsagiError && err.trace.length === 0);
  });
});

describe('값 들여다보기', () => {
  function peeks(source: string, files: Record<string, string> = {}): { text: string; peeked: Peek[]; warned: Warning[] } {
    const peeked: Peek[] = [];
    const warned: Warning[] = [];
    let text = '';
    run(source, { write: (chunk) => { text += chunk; }, read: () => -1, load: (file) => files[file] ?? null, warn: (warning) => warned.push(warning), peek: (peek) => peeked.push(peek) });
    return { text, peeked, warned };
  }

  test('값을 위치와 함께 내보내고 그대로 반환한다', () => {
    assert.deepEqual(peeks('미이이야하 푸릿 미야하 야하!! 야하!!!\n'), { text: '5\n', peeked: [{ text: '2', pos: { line: 1, col: 10 } }], warned: [] });
  });

  test('리스트와 함수도 미이이야하처럼 보여 준다', () => {
    const { peeked } = peeks(lines('우라-야하! 하아! 우', '푸루야 우', '하아?', '미야아아 우 미야하 유후후후후 야하! 야하!!!', '미야아아 우라 미야하 하아'));
    assert.deepEqual(peeked.map((peek) => peek.text), ['[1, 2, 3]', '하아']);
  });

  test('문으로 써도 경고하지 않는다', () => {
    const { peeked, warned } = peeks('미야하 유후 야하! 우이\n');
    assert.deepEqual(peeked, [{ text: '[1]', pos: { line: 1, col: 1 } }]);
    assert.deepEqual(warned, []);
  });

  test('이 미야하는 매개변수가 1개인 함수다', () => {
    const { text, peeked } = peeks('미이이야하 야앗 이 미야하 유후후후후 야하! 야하!!!\n');
    assert.equal(text, '[1, 2, 3]\n');
    assert.deepEqual(peeked, [1, 2, 3].map((n) => ({ text: String(n), pos: { line: 1, col: 12 } })));
  });

  test('고르지 않은 분기의 값은 내보내지 않는다', () => {
    const { text, peeked } = peeks('미이이야하 푸루 야하 야하 미야하 야하! 미야하 야하!!\n');
    assert.equal(text, '1\n');
    assert.deepEqual(peeked.map((peek) => peek.text), ['1']);
  });

  test('모듈 안에서는 파일 이름이 붙는다', () => {
    const { peeked } = peeks('미야아아 야 야푸푸푸푸푸 우랏\n', { '우랏.yaha': '미야하 야하!!!!!!!\n' });
    assert.deepEqual(peeked, [{ text: '7', pos: { line: 1, col: 1, file: '우랏.yaha' } }]);
  });

  test('peek가 없는 IO에서는 아무것도 내보내지 않는다', () => {
    assert.equal(exec('미이이야하 미야하 야하!!\n'), '2\n');
  });
});

describe('입출력 키워드 경고와 함수 값', () => {
  test('값만 계산하는 키워드를 문으로 쓰면 경고한다', () => {
    for (const source of ['미이야하 야하!', '야푸야하 우이', '유후후후후후후후후후후후 야하! 우이', '유후후후후후후후후후후후후 우이 우이', '야푸푸푸푸']) {
      assert.equal(warnings(source).warned.length, 1, source);
    }
  });

  test('읽기 키워드와 푸루야! 는 문으로 써도 경고하지 않는다', () => {
    for (const source of ['야푸푸', '야푸푸푸', '푸루 야하 야하! 푸루야! 우이']) {
      assert.deepEqual(warnings(source).warned, [], source);
    }
  });

  test('인자를 받는 입출력 키워드는 이 로 함수 값이 된다', () => {
    assert.equal(exec('미이이야하 야앗 이 미이야하 유후 야하! 유후 이야하!! 우이'), '[[49], [45, 50]]\n');
    assert.equal(exec(`미이이야하 야앗 후응 이 유후후후후후후후후후후후 야하! 유후 유후 야하!! 유후 야하! 유후 야하!!! 우이 우이`), '[[[2], [3]]]\n');
    fails('미이이야하 이 야푸푸', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이 푸루! 야하 야하', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 이 미이이이이이야하 우이', "'이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
  });
});

describe('인코더', () => {
  test('정수 왕복', () => {
    for (const n of [0n, 1n, 12n, 13n, 72n, 1000n, 50864n, -5n, -100n, 123456789n]) {
      assert.equal(exec(`미이이야하 ${encodeNumber(n)}`), `${n}\n`);
    }
  });

  test('글 왕복', () => {
    const text = '우라! Hello\n푸루루\t🐰\n\n끝';
    assert.equal(exec(encodeText(text)), text);
    assert.equal(exec(encodeText('')), '');
  });

  test('글을 목록 식으로', () => {
    assert.equal(exec(`미이이야하 ${encodeList('AB')}`), '[65, 66]\n');
    assert.equal(exec(`미이이이이야하 ${encodeList('우라~')}`), '우라~');
  });
});

describe('딕셔너리', () => {
  test('넣고 찾고 빼고 키 순서로 보여 준다', () => {
    const source = lines(
      '미야아아 우 피야야 우라랏 야하!! 피야야 우랏 야하! 피야',
      '미이이야하 우',
      '미이이야하 피야야야 우랏 우',
      '미이이야하 피야야야 우라라랏 우',
      '미이이야하 피야야야야 우랏 우',
      '미이이야하 피야야 우랏 야하!!!!!!!!!! 우',
      '미이이야하 우',
      '미이이야하 피야',
    );
    assert.equal(exec(source), lines('{우랏: 1, 우라랏: 2}', '[1]', '[]', '{우라랏: 2}', '{우랏: 10, 우라랏: 2}', '{우랏: 1, 우라랏: 2}', '{}'));
  });

  test('키는 정수, 아톰, 리스트, 딕셔너리 순서로 정렬한다', () => {
    const keys = ['우이', '우랏', '피야', '이야하!!', '유후 야하! 우이', '야하!!!!', '우라랏', '피야야 야하! 야하 피야', '유후 야하 우이'];
    const source = `미이이이이이야하 유후후후후후후후후후후후후 유후 야하!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!! 우이 야앗 이 미이야하 야앗 이 유후후 피야야야야야 피야야야야야야 ${keys.map((key) => `유후 유후 ${key} 유후 야하 우이 `).join('')}우이\n`;
    assert.equal(exec(source).trimEnd(), '-2,4,우랏,우라랏,[],[0],[1],{},{1: 0}');
  });

  test('쌍의 리스트로 만들고 같은 키는 뒤의 값이 남는다', () => {
    assert.equal(exec('미이이야하 피야야야야야야 유후 유후 야하! 유후 야하! 우이 유후 유후 야하! 유후 야하!! 우이 우이\n'), '{1: 2}\n');
  });

  test('같은 키와 값이면 같은 딕셔너리다', () => {
    const source = lines(
      '미야아아 우 피야야 야하! 야하! 피야야 야하!! 야하!! 피야',
      '미야아아 우라 피야야 야하!! 야하!! 피야야 야하! 야하! 피야',
      '미이이야하 푸루 우 우라 야하! 야하',
      '미이이야하 푸루 우 피야야야야 야하! 우라 야하! 야하',
      '미이이야하 야앗 이 피야? 유후 피야 유후 우이 우이',
    );
    assert.equal(exec(source), lines('1', '0', '[1, 0]'));
  });

  test('함수는 키가 될 수 없다', () => {
    fails('미이이야하 피야야 유후 이 푸릿 우이 야하! 피야', "(1줄 7칸) '피야야'... 함수는 딕셔너리 키가 될 수 없대! 키로는 정수, 아톰, 리스트, 딕셔너리를 쓰면 돼");
  });

  test('딕셔너리 자리에 다른 값이 오면 오류', () => {
    fails('미이이야하 피야야야 야하! 우이', "(1줄 7칸) '피야야야'에는 딕셔너리가 와야 하는데 리스트가 왔네!");
    fails('미이이야하 피야야야야야야 유후 유후 야하! 우이 우이', "'피야야야야야야'에 넘긴 리스트의 원소는 [키, 값] 쌍이어야 하는데 원소가 1개인 리스트가 있네!");
  });

  test('큰 딕셔너리도 키 순서를 지킨다', () => {
    const source = lines(
      `미야아아 우 야아아앗 우라-야하! 우라 우라라 하! 푸루야 피야야 푸리리리리릿 푸리리릿 우라라 ${encodeNumber(37n)} ${encodeNumber(1009n)} 우라라 우라 하? 피야 유후후후후 야하! ${encodeNumber(1000n)}`,
      '미야아아 우라 야앗 이 유후후 피야야야야야 우',
      '미이이야하 유후후후후후 우라',
      '미이이야하 푸루 우라 야아아아아아아아앗 이 푸루루 우라 야하! 야하',
      `미이이야하 피야야야 ${encodeNumber(37n)} 우`,
    );
    assert.equal(exec(source), lines('1000', '1', '[1]'));
  });
});

describe('패턴 더 쓰기', () => {
  test('as 패턴은 값 전체도 바인딩한다', () => {
    const source = lines(
      '우라-야하! 하아! 우',
      '푸루야 푸루루루루 우 하!',
      '  유후 우라 미야아아 우라라 유후 우라라라 야 야? 푸루 우라 우라라라 하아- 우라라',
      '  유후 우라 우라라 유후 우라 하아- 우라라',
      '  야 우',
      '하?',
      '하아?',
      '미이이야하 하아- 유후 야하! 유후 야하! 유후 야하!! 유후 야하!! 유후 야하!! 유후 야하!!! 우이',
      '미야아아 미야아아 우 유후 우라 야 유후후후후 야하!!! 야하!!!!!',
      '미이이야하 우',
      '미이이야하 우라',
    );
    assert.equal(exec(source), lines('[1, 2, 3]', '[3, 4, 5]', '3'));
  });

  test('or 패턴은 둘 중 하나에 맞으면 고른다', () => {
    const source = lines(
      '우라-야하! 하아! 우',
      '푸루야 푸루루루루 우 하!',
      '  야야 우랏- 우라 우라랏- 우라 우라',
      '  야야 야하 야야 야하! 우이 이야하!',
      '  야 야하!!!!!!!!!!',
      '하?',
      '하아?',
      '미이이야하 야앗 하아 유후 우랏- 야하!!! 유후 우라랏- 야하!!!! 유후 야하! 유후 우이 유후 우라라랏 우이',
    );
    assert.equal(exec(source), '[3, 4, -1, -1, 10]\n');
  });

  test('바인딩에도 쓸 수 있다', () => {
    assert.equal(exec('미야아아 야야 유후 우 야 우 유후 야하!!! 우이\n미이이야하 우\n'), '3\n');
    fails('미야아아 야야 우랏 야하! 유후 야하!! 우이', '패턴에 안 맞는 값이네... [2] 말이야!');
  });

  test('잘못 쓴 패턴은 오류', () => {
    fails('미야아아 미야아아 야하! 우 야하!', "패턴 안의 '미야아아' 다음엔 값 전체를 바인딩할 변수가 와야 한대!");
    fails('미야아아 야야 우 야 야하!', "'야야'로 묶은 두 패턴은 같은 변수를 바인딩해야 한대! 한쪽에만 있는 변수는 '야'로 바꾸면 돼");
    fails('미야아아 미야아아 우 우 야하!', "'우'와 글자 수가 같은 변수가 이미 있네!");
  });
});

describe('표준 모듈', () => {
  const use = (n: number, fn: number, args: string) => exec(`미야아아 우 유후후 유후후후후후후후후후 야하${'!'.repeat(fn)} 야푸푸푸푸푸 야하${'!'.repeat(n)}\n미이이야하 우- ${args}\n`);
  const list = (...items: number[]) => items.map((n) => `유후 ${n < 0 ? '이' : ''}야하${'!'.repeat(Math.abs(n))} `).join('') + '우이';
  const text = (value: string) => [...value].map((c) => `유후 ${encodeNumber(BigInt(c.codePointAt(0)!))} `).join('') + '우이';
  const pick = (n: number, fn: number, args: string) => use(n, fn, args).trimEnd();

  test('1번 수', () => {
    assert.equal(pick(1, 0, list(1, 2, 3, 4)), '10');
    assert.equal(pick(1, 1, list(1, 2, 3, 4)), '24');
    assert.equal(pick(1, 2, `야하!! 야하!!!!!`), '5');
    assert.equal(pick(1, 3, `야하!! 야하!!!!!`), '2');
    assert.equal(pick(1, 4, `이야하!!!`), '3');
    assert.equal(pick(1, 5, `야하!! 야하!!!!!!!!!!`), '1024');
    assert.equal(pick(1, 5, `야하!! 이야하!`), '1');
    assert.equal(pick(1, 6, `이야하!!!! 야하!!!!!!`), '2');
  });

  test('2번 리스트', () => {
    assert.equal(pick(2, 0, `야하! ${list(5, 6, 7)}`), '6');
    assert.equal(pick(2, 1, list(5, 6, 7)), '7');
    assert.equal(pick(2, 2, list(5, 6)), '[[0, 5], [1, 6]]');
    assert.equal(pick(2, 3, `이 푸릿 ${list(1, 2, 3)} ${list(10, 20)}`), '[11, 22]');
    assert.equal(pick(2, 4, `이 푸릿 야하 ${list(1, 2, 3)}`), '[0, 1, 3, 6]');
    assert.equal(pick(2, 5, `이 야하? ${list(1, 2)}`), '[[1, 2], []]');
    assert.equal(pick(2, 6, list(3, 1, 3, 5, 1)), '[3, 1, 5]');
    assert.equal(pick(2, 7, `후응 이 푸루 야하!!! ${list(3, 1, 3)}`), '2');
  });

  test('3번 문자열', () => {
    const show = (n: number, args: string) => use(3, n, args).trimEnd();
    assert.equal(show(0, text('a\nb')), '[[97], [98]]');
    assert.equal(show(1, text(' ab  c ')), '[[97, 98], [99]]');
    assert.equal(show(2, text('  ab ')), '[97, 98]');
    assert.equal(show(3, `${text('ab')} ${text('abc')}`), '1');
    assert.equal(show(4, `${text('bc')} ${text('abc')}`), '1');
    assert.equal(show(5, `${text('x')} ${text('abc')}`), '0');
    assert.equal(show(6, `${text('aa')} ${text('a')} ${text('aaaaa')}`), '[97, 97, 97]');
  });

  test('4번 딕셔너리', () => {
    const dict = '피야야 우랏 야하! 피야';
    assert.equal(pick(4, 0, `우라랏 야하!!!!!!! ${dict}`), '7');
    assert.equal(pick(4, 1, `우랏 후응 이 푸릿 야하!!!! 야하 ${dict}`), '{우랏: 5}');
    assert.equal(pick(4, 1, `우라랏 후응 이 푸릿 야하! 야하 ${dict}`), '{우랏: 1, 우라랏: 1}');
    assert.equal(pick(4, 2, `우랏 ${dict}`), '1');
    assert.equal(pick(4, 3, dict), '[우랏]');
    assert.equal(pick(4, 4, dict), '[1]');
    assert.equal(pick(4, 5, dict), '1');
    assert.equal(pick(4, 6, list(2, 1, 2)), '{1: 1, 2: 2}');
    assert.equal(pick(4, 7, `${dict} 피야야 우랏 야하!! 피야야 우라랏 야하! 피야`), '{우랏: 2, 우라랏: 1}');
  });

  test('한 번만 실행하고 같은 값을 다시 쓴다', () => {
    assert.equal(exec('미이이야하 푸루 야푸푸푸푸푸 야하! 야푸푸푸푸푸 야하! 야하! 야하\n'), '1\n');
  });

  test('없는 번호는 오류', () => {
    fails('미이이야하 야푸푸푸푸푸 야하!!!!!', "(1줄 7칸) 5번 표준 모듈은 없대! 1번부터 4번까지 골라 쓰면 돼");
  });

  test('표준 모듈 안에서 난 오류는 모듈 번호와 부른 자리를 보여 준다', () => {
    assert.throws(
      () => exec('미야아아 유후 우 야 야푸푸푸푸푸 야하!\n미이이야하 우- 야하!\n'),
      (err: unknown) => err instanceof UsagiError && /^하아\? 하아\? \(표준 모듈 1번 \d+줄 \d+칸\)/.test(err.message) && explain(err).endsWith("(2줄 7칸) '우-'에서 불렀어"),
    );
  });
});

describe('빠른 실행 경로', () => {
  const ADD = ['우라-야하! 하아! 우', '푸루야 푸루 우 야하 야하 푸릿 야하! 하아- 푸리릿 우 야하!', '하아?'];

  test('고르지 않은 쪽의 잘못된 식도 고른 쪽 다음에 알린다', () => {
    fails('미이이야하 푸루 야하 야하 야하!! 이 야하', "(1줄 23칸) '이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 푸루 야하 야하! 이 야하 야하!!', "(1줄 19칸) '이' 다음엔 인자를 받는 키워드나 생성자가 와야 한대");
    fails('미이이야하 푸루 야하 야하 푸리리리릿 야하! 야하 이 야하', "(1줄 16칸) 0으로 나누라는 거야!?");
    fails('미이이야하 푸릿 우라 이 야하', "'우라'... 처음 보는 변수래!");
  });

  test('늘 같은 식의 오류는 실행할 때만 난다', () => {
    assert.equal(exec('미이이야하 푸루 야하 야하 야하!! 푸리리리릿 야하! 야하'), '2\n');
    assert.equal(exec(lines('우라-야하! 하아! 우', '푸루야 유후 야하! 야하!!', '하아?', '미이이야하 야하!!!')), '3\n');
    fails('미이이야하 유후 야하! 유후 야하! 야하!!', "(1줄 14칸) '유후'에는 리스트가 와야 하는데 정수가 왔네!");
  });

  test('같은 함수를 다시 불러도 오류의 호출 경로가 쌓이지 않는다', () => {
    const session = new Session(io('').io);
    const fn = session.run(lines('우라-야하! 하아! 우', '푸루야 이 야하', '하아?', '', '우라-야하! 하아아! 우', '푸루야 푸릿 야하! 하아- 우', '하아아?', '', '푸루야 하아아'));
    const seen = [1, 2, 3].map(() => {
      try {
        session.invoke(fn, [1n]);
      } catch (err) {
        return explain(err as UsagiError);
      }
    });
    assert.match(seen[0]!, /'하아-'에서 불렀어$/);
    assert.deepEqual(seen, [seen[0], seen[0], seen[0]]);
  });

  test('긴 리스트 리터럴은 스택을 쓰지 않는다', () => {
    const text = '우사기 yaha '.repeat(2000);
    assert.equal(exec(encodeText(text)), text);
    assert.equal(exec(`미야아아 우 야하!\n미이이야하 유후후후후후 ${'유후 우 '.repeat(20000)}우이`), '20000\n');
  });

  test('얕은 호출과 깊은 호출이 이어져도 결과와 호출 경로가 같다', () => {
    for (const depth of [1, 10, 25, 40, 100, 3000]) assert.equal(exec(lines(...ADD, `미이이야하 하아- ${encodeNumber(BigInt(depth))}`)), `${depth}\n`);
    const nested = ['우라-야하! 하아! 우', '푸루야 푸루 우 야하 야하 푸릿 야하! 유후후 야앗 우라-야하! 우라 하! 푸루야 하아- 푸리릿 우라 야하! 하? 유후 우 우이', '하아?'];
    for (const depth of [5, 50, 2000]) assert.equal(exec(lines(...nested, `미이이야하 하아- ${encodeNumber(BigInt(depth))}`)), `${depth}\n`);
    const broken = ['우라-야하! 하아! 우', '푸루야 푸루 우 야하 유후후 우이 푸릿 야하! 하아- 푸리릿 우 야하!', '하아?'];
    for (const depth of [3, 30, 3000]) {
      assert.throws(
        () => exec(lines(...broken, `미이이야하 하아- ${encodeNumber(BigInt(depth))}`)),
        (err: unknown) => err instanceof UsagiError && err.trace.length === 2 && err.trace[0].kind === 'call' && err.trace[0].count === depth,
      );
    }
  });

  test('변수에 담긴 함수는 매개변수 개수가 달라도 자리에 맞게 부른다', () => {
    const apply = lines('우라-야하! 하아! 우 우라', '푸루야 푸릿 야하! 우- 우라 야하!!', '하아?', '미이이야하 하아- 이 푸릿 야하!!!');
    assert.equal(exec(apply), '6\n');
    fails(apply + '미이이야하 하아- 이 우랏- 야하!!!\n', "(2줄 5칸) '푸릿'에는 정수가 와야 하는데 리스트가 왔네!");
  });
});
