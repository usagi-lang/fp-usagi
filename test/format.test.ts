import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { format } from '../src/format.ts';
import { run } from '../src/interpreter.ts';
import { UsagiError } from '../src/error.ts';
import { LANGUAGE } from '../src/language.ts';
import { parse } from '../src/parser.ts';
import { Words } from '../src/words.ts';

const words = new Words(LANGUAGE);
const tidy = (source: string, file?: string) => format(source, words, file);
const lines = (...rows: string[]) => rows.join('\n') + '\n';

function output(source: string): string {
  let text = '';
  run(source, { write: (chunk) => { text += chunk; }, read: () => -1 });
  return text;
}

const messy = lines(
  '# 리스트 합',
  '우라-야하!   하아! 우',
  '    푸루야 푸루루루루 우 하!',
  '        우이 야하      # 빈 리스트',
  '        유후 우라 우라라',
  '              푸릿 우라 하아- 우라라',
  '      하?',
  '하아?',
  '',
  '',
  '미이이야하   하아- 유후 야하! 유후 야하!! 우이   ',
);

const tidied = lines(
  '# 리스트 합',
  '우라-야하! 하아! 우',
  '푸루야 푸루루루루 우 하!',
  '  우이 야하 # 빈 리스트',
  '  유후 우라 우라라',
  '    푸릿 우라 하아- 우라라',
  '하?',
  '하아?',
  '',
  '미이이야하 하아- 유후 야하! 유후 야하!! 우이',
);

describe('코드 정리', () => {
  test('말 사이를 한 칸으로 맞추고 줄 끝 공백을 지운다', () => {
    assert.equal(tidy('미야아아   우    야하!!   \n미이이야하  우\n'), '미야아아 우 야하!!\n미이이야하 우\n');
  });

  test('하! 블록 안은 한 단계 들여 쓰고 하?는 여는 줄과 맞춘다', () => {
    assert.equal(
      tidy(lines('푸루 야하 야하 하!', '푸루 야하! 야하! 하!', '미이이야하 야하!', '      하?', '        하?')),
      lines('푸루 야하 야하 하!', '  푸루 야하! 야하! 하!', '    미이이야하 야하!', '  하?', '하?'),
    );
  });

  test('탭을 스페이스로 바꾼다', () => {
    assert.equal(tidy('푸루 야하 야하 하!\n\t미이이야하 야하!\n하?\n'), '푸루 야하 야하 하!\n  미이이야하 야하!\n하?\n');
  });

  test('함수 본문은 들여 쓰지 않는다', () => {
    assert.equal(tidy(messy), tidied);
  });

  test('익명 함수의 본문은 한 단계 들여 쓴다', () => {
    assert.equal(
      tidy(lines('미야아아 우 야앗 우라-야하! 우 하!', '푸루야 푸릿 우 야하!', '하? 유후 야하! 우이', '미이이야하 우')),
      lines('미야아아 우 야앗 우라-야하! 우 하!', '  푸루야 푸릿 우 야하!', '하? 유후 야하! 우이', '미이이야하 우'),
    );
  });

  test('이어 쓴 줄은 앞 줄보다 한 단계 더 들여 쓴다', () => {
    assert.equal(
      tidy(lines('미이이야하 푸릿', '          야하!', '      야하!!', '미이이야하 야하')),
      lines('미이이야하 푸릿', '  야하!', '  야하!!', '미이이야하 야하'),
    );
  });

  test('덜 들여 쓴 줄을 이어 쓴 줄로 바꾸지 않는다', () => {
    const source = lines('우라-야하! 하아! 우', '푸루야 우', '하아?', '미이이야하 하아-', '야하!');
    assert.equal(tidy(source), source);
  });

  test('match 분기 나눔을 지킨다', () => {
    const source = lines('미이이야하 푸루루루루 야하!! 하!', '    야하! 야하!!!', '  야 야하!!!!', '   야하!! 야하!!!!!', '하?');
    const result = tidy(source);
    assert.equal(result, lines('미이이야하 푸루루루루 야하!! 하!', '  야하! 야하!!!', '  야 야하!!!!', '  야하!! 야하!!!!!', '하?'));
    assert.equal(output(result), output(source));
  });

  test('빈 줄은 한 줄로 줄이고 파일 처음과 끝의 빈 줄을 지운다', () => {
    assert.equal(tidy('\n\n미이이야하 야하!\n  \n\n\n미이이야하 야하!!\n\n\n'), '미이이야하 야하!\n\n미이이야하 야하!!\n');
  });

  test('주석은 코드 뒤에 한 칸 띄우고, 주석만 있는 줄은 아래 코드 줄에 맞춘다', () => {
    assert.equal(
      tidy(lines('미야아아 우 야하!#하나', '      # 조건', '푸루 우 야하! 하!', '미이이야하 우   #  출력  ', '# 끝', '하?')),
      lines('미야아아 우 야하! #하나', '# 조건', '푸루 우 야하! 하!', '  미이이야하 우 #  출력', '  # 끝', '하?'),
    );
  });

  test('CRLF 줄 끝과 BOM을 지킨다', () => {
    assert.equal(tidy('﻿미이이야하   야하!\r\n\r\n\r\n미이이야하 야하!!\r\n'), '﻿미이이야하 야하!\r\n\r\n미이이야하 야하!!\r\n');
  });

  test('빈 파일은 빈 채로 둔다', () => {
    assert.equal(tidy(''), '');
    assert.equal(tidy('\n  \n\n'), '');
  });

  test('두 번 정리해도 같다', () => {
    for (const source of [messy, '푸루 야하 야하 하!\n\t미이이야하 야하!\n하?\n', '미이이야하 푸릿\n          야하!\n      야하!!\n']) {
      const once = tidy(source);
      assert.equal(tidy(once), once);
    }
  });

  test('정리해도 실행 결과가 같다', () => {
    assert.equal(output(messy), '3\n');
    assert.equal(output(tidy(messy)), '3\n');
  });

  test('문법 오류는 실행할 때와 같은 오류를 낸다', () => {
    const source = '푸루 우 하!\n';
    const expected = (() => {
      try {
        parse(source, words, '우랏.yaha');
      } catch (err) {
        return err as UsagiError;
      }
    })()!;
    assert.throws(() => tidy(source, '우랏.yaha'), (err) => err instanceof UsagiError && err.message === expected.message);
    assert.match(expected.message, /^하아\? 하아\? \(우랏\.yaha 1줄 6칸\)/);
  });
});
