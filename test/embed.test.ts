import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Session, UsagiError, arity, atom, check, explain, fromValue, isFunction, run, show, textOf, toValue } from '../src/embed.ts';
import type { Func, HostModule, IO, Plain, Value } from '../src/embed.ts';

const lines = (...rows: string[]) => rows.join('\n') + '\n';

function open(hosts?: HostModule[]): { session: Session; out: () => string; io: IO } {
  let text = '';
  const io: IO = { write: (chunk) => { text += chunk; }, read: () => -1, hosts };
  return { session: new Session(io), out: () => text, io };
}

function functions(value: Value): Func[] {
  const items = fromValue(value) as Plain[];
  return items.map((item) => {
    assert.ok(isFunction(item as Value));
    return item as Func;
  });
}

function rejects(work: () => unknown, message: string): void {
  assert.throws(work, (err: unknown) => err instanceof UsagiError && err.message === `하아? 하아? ${message}`);
}

const SQUARE = lines('우라-야하! 하아! 우', '푸루야 푸리리릿 우 우', '하아?');
const CLAMP = lines('우라-야하! 하아! 우 우라 우라라', '푸루야 푸루루 우라라 우 우 푸루루루 우라라 우라 우라 우라라', '하아?', '', '푸루야 유후 하아 우이');
const helper: HostModule = { name: '도우미', file: '도우미 모듈', source: CLAMP };

describe('임베딩 API: run', () => {
  test('맨 위에서 푸루야로 반환한 값을 돌려준다', () => {
    const { session, out } = open();
    assert.equal(session.run('미이이야하 야하!\n푸루야 야하!!!\n'), 3n);
    assert.equal(out(), '1\n');
  });

  test('반환하지 않으면 0을 돌려준다', () => {
    assert.equal(open().session.run('미이이야하 야하!\n'), 0n);
    assert.equal(run('미야아아 우 야하!\n', { write: () => {}, read: () => -1 }), 0n);
  });

  test('맨 위의 꼬리 호출도 결과를 돌려준다', () => {
    assert.equal(open().session.run(SQUARE + '푸루야 하아- 야하!!!\n'), 9n);
  });

  test('파일 이름을 주면 오류 위치에 붙는다', () => {
    rejects(() => open().session.run('미이이야하 우\n', 'main.yaha'), "(main.yaha 1줄 7칸) '우'... 처음 보는 변수래! 글자 수가 1인 변수는 정의되지 않았어");
  });

  test('같은 세션은 바인딩을 이어서 쓴다', () => {
    const { session } = open();
    session.run('미야아아 우 야하!!\n');
    assert.equal(session.run('푸루야 푸릿 우 야하!\n'), 3n);
  });
});

describe('임베딩 API: invoke', () => {
  test('모든 종류의 함수 값을 부른다', () => {
    const { session } = open();
    const source =
      SQUARE +
      '\n' +
      '푸루야 유후 하아 유후 우라-야하! 우 우라 하! 푸루야 푸리릿 우 우라 하? 유후 이 푸릿 유후 후응 이 푸리리릿 야하!! 유후 후으응 하아 하아 유후 후으으으응 이 푸리릿 유후 이 야앗 우이\n';
    const [square, minus, add, double, fourth, flipped, map] = functions(session.run(source));
    assert.equal(session.invoke(square, [3n]), 9n);
    assert.equal(session.invoke(minus, [10n, 4n]), 6n);
    assert.equal(session.invoke(add, [2n, 3n]), 5n);
    assert.equal(session.invoke(double, [7n]), 14n);
    assert.equal(session.invoke(fourth, [3n]), 81n);
    assert.equal(session.invoke(flipped, [10n, 4n]), -6n);
    assert.equal(show(session.invoke(map, [square, toValue([1, 2, 3])])), '[1, 4, 9]');
    assert.deepEqual([square, minus, add, double, fourth, flipped, map].map(arity), [1, 2, 2, 1, 1, 2, 2]);
  });

  test('함수가 아니거나 인자 개수가 다르면 오류', () => {
    const { session } = open();
    const [square] = functions(session.run(SQUARE + '푸루야 유후 하아 우이\n'));
    rejects(() => session.invoke(3n, []), '호스트가 부른 자리에는 함수가 와야 하는데 정수가 왔네!');
    rejects(() => session.invoke(square, [1n, 2n]), "'하아' 함수는 매개변수가 1개인데 인자가 2개 왔어!");
  });

  test('함수 안에서 난 오류는 위치와 호출 경로를 보여 준다', () => {
    const { session } = open();
    const [outer] = functions(session.run(lines('우라-야하! 하아! 우', '푸루야 푸릿 야하! 하아아- 우', '하아?', '', '우라-야하! 하아아! 우', '푸루야 유후후 우', '하아아?', '', '푸루야 유후 하아 우이'), 'lib.yaha'));
    assert.throws(
      () => session.invoke(outer, [toValue([])]),
      (err: unknown) => err instanceof UsagiError && err.message.startsWith('하아? 하아? (lib.yaha 6줄 5칸)') && explain(err).endsWith("(lib.yaha 2줄 12칸) '하아아-'에서 불렀어"),
    );
    assert.equal(session.invoke(outer, [toValue([4])]), 5n);
  });

  test('꼬리 호출은 깊이가 늘지 않는다', () => {
    const { session } = open();
    const [count] = functions(session.run(lines('우라-야하! 하아! 우 우라', '푸루야 푸루 우 야하 우라 하아- 푸리릿 우 야하! 푸릿 우라 야하!', '하아?', '', '푸루야 유후 하아 우이')));
    assert.equal(session.invoke(count, [200_000n, 0n]), 200_000n);
  });

  test('실행 중에 다시 부르면 Error', () => {
    let session: Session;
    const io: IO = { write: () => { session.invoke(3n, []); }, read: () => -1 };
    session = new Session(io);
    assert.throws(() => session.run('미이이야하 야하!\n'), (err: unknown) => err instanceof Error && !(err instanceof UsagiError) && err.message.includes('다시 부를 수 없습니다'));
    assert.equal(session.run('푸루야 야하!!\n'), 2n);
  });
});

describe('값 변환', () => {
  test('JS 값을 우사기랭 값으로 바꾸고 되돌린다', () => {
    const value = toValue([1, -2n, true, false, '우라!', [], new Map<unknown, unknown>([[atom(2), [3]], [1, 'a']]) as never]);
    assert.equal(show(value), '[1, -2, 1, 0, [50864, 46972, 33], [], {1: [97], 우라랏: [3]}]');
    const back = fromValue(value) as Plain[];
    assert.deepEqual(back.slice(0, 6), [1n, -2n, 1n, 0n, [50864n, 46972n, 33n], []]);
    assert.deepEqual([...(back[6] as Map<Plain, Plain>).entries()], [[1n, [97n]], [atom(2), [3n]]]);
  });

  test('문자열은 textOf로 읽는다', () => {
    assert.equal(textOf(toValue('우라! yaha')), '우라! yaha');
    assert.equal(textOf(toValue([])), '');
    assert.equal(textOf(toValue([-1])), null);
    assert.equal(textOf(toValue([[1]])), null);
    assert.equal(textOf(3n), null);
  });

  test('우사기랭 값은 그대로 지나간다', () => {
    const { session } = open();
    const [square] = functions(session.run(SQUARE + '푸루야 유후 하아 우이\n'));
    const pair = toValue([square, atom(1)]);
    const [fn, tag] = fromValue(pair) as Plain[];
    assert.equal(fn, square);
    assert.deepEqual(tag, atom(1));
    assert.equal(session.invoke(fn as Func, [5n]), 25n);
  });

  test('바꿀 수 없는 값은 TypeError', () => {
    for (const bad of [1.5, Number.NaN, null, undefined, {}, { kind: 'cat' }]) assert.throws(() => toValue(bad as never), TypeError);
    const { session } = open();
    const [square] = functions(session.run(SQUARE + '푸루야 유후 하아 우이\n'));
    assert.throws(() => toValue(new Map([[square, 1]])), TypeError);
    assert.throws(() => atom(0), TypeError);
  });
});

describe('호스트 모듈', () => {
  test('음수 번호로 불러온다', () => {
    const { session, out } = open([helper]);
    session.run(lines('미야아아 유후 우 야 야푸푸푸푸푸 이야하!', '미이이야하 우- 야하! 야하!!!!! 야하!!!!!!!', '미이이야하 우- 야하! 야하!!!!! 야하!!!'));
    assert.equal(out(), '5\n3\n');
  });

  test('처음 한 번만 실행하고 같은 값을 다시 쓴다', () => {
    const { session, out } = open([{ name: '인사', file: '인사 모듈', source: '미이이야하 야하!\n푸루야 야하!!\n' }]);
    assert.equal(session.run('미야아아 우 야푸푸푸푸푸 이야하!\n미야아아 우라 야푸푸푸푸푸 이야하!\n푸루야 푸릿 우 우라\n'), 4n);
    assert.equal(out(), '1\n');
  });

  test('없는 번호는 오류', () => {
    rejects(() => open([helper]).session.run('미야아아 우 야푸푸푸푸푸 이야하!!\n'), '(1줄 8칸) -2번 호스트 모듈은 없대! 이 실행 환경에는 -1번만 있어');
    rejects(() => open([helper, helper]).session.run('미야아아 우 야푸푸푸푸푸 이야하!!!\n'), '(1줄 8칸) -3번 호스트 모듈은 없대! 이 실행 환경에는 -1번부터 -2번까지 있어');
  });

  test('호스트 모듈이 없는 실행 환경에서는 오류', () => {
    rejects(() => open().session.run('미야아아 우 야푸푸푸푸푸 이야하!\n'), '(1줄 8칸) -1번 호스트 모듈은 여기 없대! 호스트 모듈은 그 모듈을 넣어 주는 실행 환경에서만 쓸 수 있어');
  });

  test('호스트 모듈 안에서 난 오류는 모듈 파일 이름과 부른 자리를 보여 준다', () => {
    const broken: HostModule = { name: '깨짐', file: '깨진 모듈', source: lines('우라-야하! 하아! 우', '푸루야 유후후 우', '하아?', '', '푸루야 유후 하아 우이') };
    assert.throws(
      () => open([broken]).session.run(lines('미야아아 유후 우 야 야푸푸푸푸푸 이야하!', '미이이야하 우- 우이')),
      (err: unknown) => err instanceof UsagiError && err.message.startsWith('하아? 하아? (깨진 모듈 2줄 5칸)') && explain(err).endsWith("(2줄 7칸) '우-'에서 불렀어"),
    );
  });

  test('자기 자신을 불러오면 순환 오류', () => {
    const loop: HostModule = { name: '순환', file: '순환 모듈', source: '푸루야 야푸푸푸푸푸 이야하!\n' };
    assert.throws(
      () => open([loop]).session.run('미야아아 우 야푸푸푸푸푸 이야하!\n'),
      (err: unknown) => err instanceof UsagiError && err.message.includes('모듈을 불러오는 순서가 돌고 있대! 순환 모듈 → 순환 모듈 말이야!'),
    );
  });

  test('표준 모듈과 아톰 모듈은 그대로 쓴다', () => {
    const { session, out } = open([helper]);
    session.run(lines('미야아아 유후 우 야 야푸푸푸푸푸 야하!', '미야아아 유후 우라 야 야푸푸푸푸푸 이야하!', '미이이야하 우라- 야하 야하!!!!!!!!!! 우- 유후 야하!!!!!!! 유후 야하!!!!!!! 우이'));
    assert.equal(out(), '10\n');
  });
});

describe('검사기와 호스트 모듈', () => {
  const program = lines('미야아아 유후 우 야 야푸푸푸푸푸 이야하!', '미이이야하 야아아앗 우 야하 우이');
  const messages = (options: Parameters<typeof check>[1]) => check(program, options).map((problem) => `${problem.kind} ${problem.message}`);

  test('hosts를 주지 않으면 모르는 값으로 넘어간다', () => {
    assert.deepEqual(messages({}), []);
  });

  test('빈 hosts는 실행할 때와 같은 오류', () => {
    assert.deepEqual(messages({ hosts: [] }), ['error 하아? 하아? (1줄 13칸) -1번 호스트 모듈은 여기 없대! 호스트 모듈은 그 모듈을 넣어 주는 실행 환경에서만 쓸 수 있어']);
  });

  test('hosts를 주면 모듈 안까지 따라가서 매개변수 개수를 검사한다', () => {
    assert.deepEqual(messages({ hosts: [helper] }), ["error 하아? 하아? (2줄 7칸) '야아아앗'에 넘긴 함수는 매개변수가 2개여야 하는데 3개네!"]);
    assert.deepEqual(check(lines('미야아아 유후 우 야 야푸푸푸푸푸 이야하!!', '미이이야하 우- 야하 야하 야하'), { hosts: [helper] }).map((problem) => problem.message), [
      '하아? 하아? (1줄 13칸) -2번 호스트 모듈은 없대! 이 실행 환경에는 -1번만 있어',
    ]);
  });
});

describe('임베딩으로 만드는 호스트', () => {
  test('프레임 루프: 초기 · 다음 · 그리기 함수를 프레임마다 부른다', () => {
    const { session } = open([helper]);
    const game = lines(
      '미야아아 유후 우 야 야푸푸푸푸푸 이야하!',
      '',
      '우라-야하! 하아! 우라',
      '푸루야 우라',
      '하아?',
      '',
      '우라-야하! 하아아! 우라 우라라',
      '푸루야 우- 야하 푸리리릿 야하!!!!! 야하!!!!!!!!!! 푸릿 우라 우라라',
      '하아아?',
      '',
      '우라-야하! 하아아아! 우라',
      '푸루야 유후 우라 우이',
      '하아아아?',
      '',
      '푸루야 유후 하아 유후 하아아 유후 하아아아 우이',
    );
    assert.deepEqual(check(game, { hosts: [helper] }), []);
    const [init, next, draw] = functions(session.run(game, 'game.yaha'));
    assert.deepEqual([init, next, draw].map(arity), [1, 2, 1]);
    let state = session.invoke(init, [7n]);
    const seen: string[] = [];
    for (let frame = 1; frame <= 100; frame++) {
      state = session.invoke(next, [state, toValue(frame % 3)]);
      if (frame % 25 === 0) seen.push(show(session.invoke(draw, [state])));
    }
    assert.deepEqual(seen, ['[32]', '[50]', '[50]', '[50]']);
  });

  test('요청 처리: 요청마다 처리 함수를 부른다', () => {
    const { session } = open();
    const server = lines(
      '우라-야하! 하아! 우',
      '미야아아 유후 우라 유후 우라라 우이 우',
      '푸루야 푸루 우라 유후 푸릿 푸리리릿 야하!!!!!! 야하!!!!!!! 야하!!!!! 우이 유후 푸리리릿 야하!!!!!!!!!! 야하!!!!!!!!!!!!!!!!!!!! 유후 유후후후후후후 우라라 우이 유후 푸릿 푸리리릿 푸리리릿 야하!!!! 야하!!!!! 푸리리릿 야하!!!! 야하!!!!! 야하!!!! 유후 우이 우이',
      '하아?',
      '',
      '푸루야 하아',
    );
    assert.deepEqual(check(server), []);
    const handle = session.run(server, 'server.yaha');
    const respond = (path: string, body: string) => {
      const [status, text] = fromValue(session.invoke(handle, [toValue([path, body])])) as [bigint, Plain];
      return [status, textOf(toValue(text as never))];
    };
    assert.deepEqual(respond('/', '!라우'), [200n, '우라!']);
    assert.deepEqual(respond('/missing', 'x'), [404n, '']);
  });
});
