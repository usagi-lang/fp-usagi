import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { encodeNumber } from '../src/encode.ts';
import { ARM, CUT, END, ERROR, RETURN, STATEMENT, preview, record } from '../src/trace.ts';
import type { Recording } from '../src/trace.ts';
import { run } from '../src/interpreter.ts';
import type { IO, Value } from '../src/interpreter.ts';

const lines = (...rows: string[]) => rows.join('\n') + '\n';
const n = (value: number) => encodeNumber(BigInt(value));
const NAMES = { [STATEMENT]: '문', [ARM]: '분기', [RETURN]: '반환', [ERROR]: '오류', [END]: '끝', [CUT]: '상한' } as Record<number, string>;

function io(input = '', files: Record<string, string> = {}): IO {
  const codes = [...input].map((char) => char.codePointAt(0)!);
  return { write: () => {}, read: () => codes.shift() ?? -1, load: (file) => files[file] ?? null };
}

function steps(rec: Recording): string[] {
  const t = rec.timeline();
  return Array.from({ length: t.count }, (_, k) => {
    const file = t.files[k] > 0 ? ` ${t.names[t.files[k]]}` : '';
    const place = t.lines[k] ? ` ${t.lines[k]}:${t.cols[k]}` : '';
    return `${NAMES[t.kinds[k]]} ${t.depths[k]}${place}${file}`;
  });
}

const notes = (rec: Recording) => Array.from({ length: rec.count }, (_, k) => rec.view(k).note);
const vars = (rec: Recording, k: number) => rec.view(k).variables.map((v) => `${v.changed ? '*' : ''}${v.name}=${v.value}${v.text ? ` ${v.text}` : ''}`);
const stack = (rec: Recording, k: number) => rec.view(k).calls.map((c) => `${c.name}(${c.args})${c.place ? ` ${c.place.line}:${c.place.col}` : ''}${c.file ? ` ${c.file}` : ''}`);

const SUM = lines(
  '우라-야하! 하아! 우',
  '푸루야 푸루루루루 우 하!',
  '  우이 야하',
  '  유후 우라 우라라 푸릿 우라 하아- 우라라',
  '하?',
  '하아?',
  '',
  '미야아아 우 하아- 유후 야하! 유후 야하!! 우이',
  '미이이야하 우',
);

describe('기록', () => {
  test('문, 분기, 반환을 깊이와 함께 차례로 기록한다', () => {
    const rec = record(SUM, io());
    assert.deepEqual(steps(rec), [
      '문 0 8:1',
      '문 1 2:1',
      '분기 1 4:3',
      '문 2 2:1',
      '분기 2 4:3',
      '문 3 2:1',
      '분기 3 3:3',
      '반환 2 4:19',
      '반환 1 4:19',
      '반환 0 8:8',
      '문 0 9:1',
      '끝 0',
    ]);
    assert.deepEqual(notes(rec), ['우 = 3', '→ 3', '맞음 · 우라 = 1, 우라라 = [2]', '→ 2', '맞음 · 우라 = 2, 우라라 = []', '→ 0', '맞음', '→ 0', '→ 2', '→ 3', '출력 3', '']);
    assert.equal(rec.view(2).arm, 2);
    assert.equal(rec.view(6).arm, 1);
    assert.equal(rec.view(9).from, '하아');
    assert.equal(rec.failure, undefined);
  });

  test('변수는 글자 수 순서로 보이고, 같은 호출 안에서 바뀐 것만 표시한다', () => {
    const rec = record(SUM, io());
    assert.deepEqual(vars(rec, 0), []);
    assert.deepEqual(vars(rec, 1), ['*우=[1, 2]']);
    assert.deepEqual(vars(rec, 2), ['우=[1, 2]', '*우라=1', '*우라라=[2]']);
    assert.deepEqual(vars(rec, 7), ['우=[2]', '우라=2', '우라라=[]']);
    assert.deepEqual(vars(rec, 10), ['*우=3']);
    assert.deepEqual(vars(rec, 11), ['우=3']);
  });

  test('호출 스택은 안쪽부터 보이고, 꼬리 호출은 맨 위를 바꾼다', () => {
    const rec = record(SUM, io());
    assert.deepEqual(stack(rec, 5), ['하아([]) 4:19', '하아([2]) 4:19', '하아([1, 2]) 8:8']);
    assert.deepEqual(stack(rec, 10), []);
    const loop = record(lines('우라-야하! 하아! 우 우라', '푸루 우 야하 푸루야 우라', '푸루야 하아- 푸리릿 우 야하! 푸릿 우라 우', '하아?', '미이이야하 하아- 야하!! 야하'), io());
    assert.deepEqual(steps(loop), ['문 0 5:1', '문 1 2:1', '문 1 3:1', '문 1 2:1', '문 1 3:1', '문 1 2:1', '문 1 2:9', '반환 0 5:7', '끝 0']);
    assert.deepEqual(notes(loop), ['출력 3', '거짓', '꼬리 호출 → 하아', '거짓', '꼬리 호출 → 하아', '참', '→ 3', '→ 3', '']);
    assert.deepEqual(stack(loop, 1), ['하아(2 0) 5:7']);
    assert.deepEqual(stack(loop, 6), ['하아(0 3) 5:7']);
    assert.deepEqual(vars(loop, 3), ['*우=1', '*우라=2']);
  });

  test('한 문을 두 번 기록하지 않는다', () => {
    const rec = record(
      lines('우라-야하! 하아! 우', '푸루야 우', '하아?', '미야아아 우 야하!', '미야아아 우라 하아- 우', '푸루 우 야하! 미이이야하 우', '푸루 하아- 우 야하!! 미이이야하 우라', '미이이야하 하아- 우'),
      io(),
    );
    assert.deepEqual(
      steps(rec).filter((step) => step.startsWith('문 0')),
      ['문 0 4:1', '문 0 5:1', '문 0 6:1', '문 0 6:10', '문 0 7:1', '문 0 8:1'],
    );
  });

  test('익명 함수와 표준 모듈 함수는 알아보기 쉬운 이름으로 보인다', () => {
    const map = record('미이이야하 야앗 우라-야하! 우 하! 푸루야 푸리리릿 우 우 하? 유후 야하! 유후 야하!! 우이\n', io());
    assert.deepEqual(steps(map), ['문 0 1:1', '문 1 1:22', '반환 0 1:7', '문 1 1:22', '반환 0 1:7', '끝 0']);
    assert.deepEqual(stack(map, 3), ['익명 함수(2) 1:7']);
    assert.equal(map.view(4).from, '익명 함수');
    const imported = record('미야아아 유후 우 유후 우라 야 야푸푸푸푸푸 야하!\n미이이야하 우라- 유후 야하!! 유후 이야하!!! 우이\n', io());
    assert.deepEqual(vars(imported, 2), ['*우=합', '*우라=곱']);
    assert.equal(imported.view(1).note, '→ [합, 곱, 큰 값, 작은 값, 절댓값, 거듭제곱, 최대공약수]');
    assert.equal(imported.view(3).from, '곱');
  });

  test('표준 모듈 안은 건너뛰고, 표준 모듈이 부른 사용자 함수는 따라간다', () => {
    const count = record(
      lines(
        '미야아아 유후 야 유후 야 유후 야 유후 야 유후 야 유후 야 유후 야 유후 우 우이 야푸푸푸푸푸 야하!!',
        '미이이야하 우- 우라-야하! 우라 하! 푸루야 푸루루루 우라 야하! 야하! 야하 하? 유후 야하 유후 야하!! 유후 야하!!! 우이',
      ),
      io(),
    );
    assert.deepEqual(steps(count), ['문 0 1:1', '반환 0 1:49', '문 0 2:1', '문 2 2:23', '문 2 2:23', '문 2 2:23', '반환 0 2:7', '끝 0']);
    assert.deepEqual(stack(count, 4), ['익명 함수(2) 표준 모듈 2번', '세기(익명 함수 [0, 2, 3]) 2:7']);
    assert.equal(count.view(6).note, '→ 2');
  });

  test('모듈 파일도 따라가고, 파일 이름을 함께 기록한다', () => {
    const rec = record('미이이야하 야푸푸푸푸푸 우랏\n', io('', { '우랏.yaha': lines('미야아아 우 야하!!', '푸루야 유후 우 유후 우 우이') }));
    assert.deepEqual(steps(rec), ['문 0 1:1', '문 1 1:1 우랏.yaha', '문 1 2:1 우랏.yaha', '반환 0 1:7', '문 0 1:1', '끝 0'].filter((_, k) => k !== 4));
    assert.deepEqual(notes(rec), ['출력 [2, 2]', '우 = 2', '→ [2, 2]', '→ [2, 2]', '']);
    assert.deepEqual(rec.view(1).calls.map((call) => [call.name, call.module]), [['우랏.yaha', true]]);
  });

  test('출력과 경고, 엿보기는 몇 번째 단계부터 보이는지와 함께 남긴다', () => {
    const rec = record(lines('미이이야하 야하!', '미야하 야하!!', '미이이이이이야하 유후 야하 우이', '미이이야하 야하!!!'), io());
    assert.deepEqual(
      rec.log.map((entry) => [entry.step, entry.kind, entry.text]),
      [
        [1, 'out', '1\n'],
        [2, 'peek', '2'],
        [3, 'out', '\0\n'],
        [4, 'out', '3\n'],
      ],
    );
  });

  test('오류가 나면 그 자리에서 기록을 끝낸다', () => {
    const rec = record(lines('미이이야하 야하!', '미이이야하 푸리리리릿 야하! 야하', '미이이야하 야하!!'), io());
    assert.deepEqual(steps(rec), ['문 0 1:1', '문 0 2:1', '오류 0 2:7']);
    assert.match(rec.failure!.message, /^하아\? 하아\? \(2줄 7칸\) 0으로 나누라는 거야!\?/);
    assert.deepEqual(rec.failure!.pos, { line: 2, col: 7 });
    assert.deepEqual(rec.log.map((entry) => entry.text), ['1\n']);
  });

  test('표준 모듈 안에서 난 오류는 사용자 코드의 부른 자리에 둔다', () => {
    const rec = record('미야아아 유후 우 야 야푸푸푸푸푸 야하!!\n미이이야하 우- 야하 우이\n', io());
    const t = rec.timeline();
    assert.equal(t.kinds[t.count - 1], ERROR);
    assert.deepEqual([t.lines[t.count - 1], t.cols[t.count - 1]], [2, 7]);
  });

  test('단계가 상한을 넘으면 거기서 멈춘다', () => {
    const rec = record(lines('우라-야하! 하아! 우', '푸루야 하아- 우', '하아?', '하아- 야하'), io(), 50);
    assert.equal(rec.count, 51);
    assert.equal(rec.timeline().kinds[50], CUT);
    assert.equal(rec.failure, undefined);
  });

  test('기록해도 출력은 그냥 실행할 때와 같다', () => {
    const examples = readdirSync(new URL('../examples/', import.meta.url), { withFileTypes: true });
    for (const entry of examples) {
      const folder = entry.isDirectory() ? `../examples/${entry.name}/` : '../examples/';
      const main = entry.isDirectory() ? 'main.yaha' : entry.name;
      if (!main.endsWith('.yaha')) continue;
      const files: Record<string, string> = {};
      for (const file of readdirSync(new URL(folder, import.meta.url))) if (file.endsWith('.yaha')) files[file] = readFileSync(new URL(folder + file, import.meta.url), 'utf8');
      const source = files[main];
      const input = '3\n4\n\n10\n';
      let plain = '';
      let traced = '';
      run(source, { ...io(input, files), write: (text) => (plain += text) });
      const rec = record(source, { ...io(input, files), write: (text) => (traced += text) }, 1_000_000);
      assert.equal(traced, plain, entry.name);
      assert.equal(rec.failure, undefined, entry.name);
      assert.equal(rec.timeline().kinds[rec.count - 1], END, entry.name);
      assert.equal(rec.log.filter((item) => item.kind === 'out').map((item) => item.text).join(''), plain, entry.name);
    }
  });
});

describe('값 미리보기', () => {
  const list = (...items: Value[]): Value => items.reduceRight<Value>((tail, head) => ({ kind: 'cons', head, tail }) as Value, { kind: 'empty' } as Value);
  const range = (count: number) => list(...Array.from({ length: count }, (_, k) => BigInt(k)));

  test('긴 리스트는 앞부분만 보이고 남은 개수를 알린다', () => {
    assert.equal(preview(range(3), 40), '[0, 1, 2]');
    assert.equal(preview(range(100), 20), '[0, 1, 2, 3, 4, 5, 6, … 93개 더]');
    assert.equal(preview(list(list(list(list(1n)))), 40), '[[[[…]]]]');
  });

  test('코드 포인트 리스트는 문자열로도 보인다', () => {
    const rec = record(lines('미야아아 유후 우 우이 야푸푸', '미야아아 우라 유후 우 우이'), io('hi\n'));
    assert.deepEqual(vars(rec, 2), ['우=[104, 105] "hi"', '*우라=[[104, 105]]']);
  });

  test('딕셔너리는 키 순서대로 보인다', () => {
    const rec = record(lines('미야아아 우 피야야 야하!! 야하! 피야야 야하 야하!!! 피야', '미이이야하 우'), io());
    assert.equal(rec.view(1).variables[0].value, '{0: 3, 2: 1}');
  });
});
