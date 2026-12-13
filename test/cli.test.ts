import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeNumber } from '../src/encode.ts';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'usagi-cli-'));

function ura(args: string[], input = '', cwd?: string) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', cwd });
}

function file(name: string, source: string): string {
  const path = join(folder, name);
  writeFileSync(path, source);
  return path;
}

describe('ura 명령', () => {
  test('표준 입력을 읽는다', () => {
    const result = ura([fileURLToPath(new URL('../examples/echo.yaha', import.meta.url))], '야하! 우라~\n');
    assert.equal(result.stdout, '야하! 우라~\n');
    assert.equal(result.status, 0);
  });

  test('파일 다음의 인자를 프로그램에 넘긴다', () => {
    const result = ura([file('args.yaha', '미이이야하 야푸푸푸푸\n'), '가', 'b c']);
    assert.equal(result.stdout, '[[44032], [98, 32, 99]]\n');
    assert.equal(result.status, 0);
  });

  test('푸루야! 로 멈추면 표준 오류로 알리고 1로 끝난다', () => {
    const result = ura([file('crash.yaha', '미이이야하 야하!\n푸루야! 우이\n')]);
    assert.equal(result.stdout, '1\n');
    assert.equal(result.stderr, '하아? 하아? (2줄 1칸) 여기서 멈추래!\n');
    assert.equal(result.status, 1);
  });

  test('꼬리가 아닌 재귀도 깊이 들어간다', () => {
    const source = ['우라-야하! 하아! 우', '푸루 우 야하 푸루야 야하', '푸루야 푸릿 우 하아- 푸리릿 우 야하!', '하아?', `미이이야하 하아- ${encodeNumber(300000n)}`].join('\n');
    const result = ura([file('deep.yaha', source)]);
    assert.equal(result.stdout, `${300000n * 300001n / 2n}\n`);
    assert.equal(result.status, 0);
  });

  test('오류는 표준 오류로 알리고 1로 끝난다', () => {
    const result = ura([file('error.yaha', '미이이야하 야하!\n미이이야하 유후후 우이\n')]);
    assert.equal(result.stdout, '1\n');
    assert.match(result.stderr, /^하아\? 하아\? \(2줄 7칸\) '유후후'/);
    assert.equal(result.status, 1);
  });

  test('함수 안에서 난 오류는 부른 자리까지 알린다', () => {
    const result = ura([file('trace.yaha', '우라-야하! 하아! 우\n푸루야 유후후 우\n하아?\n미이이야하 하아- 우이\n')]);
    assert.equal(result.stderr, "하아? 하아? (2줄 5칸) '유후후'... 빈 리스트에는 첫 원소가 없어!\n  (4줄 7칸) '하아-'에서 불렀어\n");
    assert.equal(result.status, 1);
  });

  test('미야하는 표준 오류로 내보낸다', () => {
    const result = ura([file('peek.yaha', '미이이야하 푸릿 미야하 야하!! 야하!!!\n')]);
    assert.equal(result.stdout, '5\n');
    assert.equal(result.stderr, '(1줄 10칸) 2\n');
    assert.equal(result.status, 0);
  });

  test('실행한 파일과 같은 폴더에서 모듈을 읽는다', () => {
    const dir = join(folder, 'project');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '우라랏.yaha'), '미이이야하 야하!\n푸루야 야하!!\n');
    writeFileSync(join(dir, 'main.yaha'), '미이이야하 야푸푸푸푸푸 우라랏\n미이이야하 야푸푸푸푸푸 우아랏\n');
    const result = ura([join(dir, 'main.yaha')], '', tmpdir());
    assert.equal(result.stdout, '1\n2\n2\n');
    assert.equal(result.status, 0);
  });

  test('모듈 파일이 없으면 알리고 1로 끝난다', () => {
    const result = ura([file('missing.yaha', '미이이야하 야푸푸푸푸푸 우라라라라라라랏\n')]);
    assert.equal(result.stderr, "하아? 하아? (1줄 7칸) '우라라라라라라랏.yaha' 파일이 없대! 실행한 파일과 같은 폴더에 두면 돼\n");
    assert.equal(result.status, 1);
  });

  test('대화형 모드는 현재 폴더에서 모듈을 읽는다', () => {
    const dir = join(folder, 'repl');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '우랏.yaha'), '푸루야 야하!!!!!!!\n');
    const result = ura([], '미이이야하 야푸푸푸푸푸 우랏\n\n미이이야하 야푸푸푸푸푸 우라랏\n\n:exit\n', dir);
    assert.match(result.stdout, /7\n/);
    assert.match(result.stderr, /'우라랏\.yaha' 파일이 없대! 현재 폴더에 두면 돼/);
  });

  test('대화형 모드는 앞에서 묶은 값을 기억한다', () => {
    const result = ura([], '미야아아 우 야하!!!\n\n미이이야하 우\n\n:exit\n');
    assert.match(result.stdout, /3\n/);
    assert.equal(result.status, 0);
  });
});

describe('ura fmt', () => {
  function project(name: string, list: Record<string, string>): string {
    const dir = join(folder, name);
    for (const [path, code] of Object.entries(list)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), code);
    }
    return dir;
  }

  test('파일을 그 자리에서 정리하고 바뀐 파일을 보여 준다', () => {
    const dir = project('fmt-file', { 'a.yaha': '미이이야하   야하!\n', 'b.yaha': '미이이야하 야하!!\n' });
    const result = ura(['fmt', 'a.yaha', 'b.yaha'], '', dir);
    assert.equal(result.stdout, 'a.yaha\n');
    assert.equal(result.status, 0);
    assert.equal(readFileSync(join(dir, 'a.yaha'), 'utf8'), '미이이야하 야하!\n');
  });

  test('폴더를 주면 안의 .yaha 파일을 모두 정리하고, 점으로 시작하는 폴더는 건너뛴다', () => {
    const dir = project('fmt-folder', { 'main.yaha': '미이이야하  야하!\n', 'lib/우랏.yaha': '푸루야  야하!!\n', '.cache/c.yaha': '미이이야하  우\n', 'note.txt': 'a  b\n' });
    const result = ura(['fmt', '.'], '', dir);
    assert.equal(result.stdout, `${join('lib', '우랏.yaha')}\nmain.yaha\n`);
    assert.equal(readFileSync(join(dir, '.cache/c.yaha'), 'utf8'), '미이이야하  우\n');
    assert.equal(readFileSync(join(dir, 'note.txt'), 'utf8'), 'a  b\n');
  });

  test('--check는 파일을 고치지 않고, 정리할 파일이 있으면 1로 끝난다', () => {
    const dir = project('fmt-check', { 'a.yaha': '미이이야하   야하!\n', 'b.yaha': '미이이야하 야하!!\n' });
    const changed = ura(['fmt', '--check', '.'], '', dir);
    assert.equal(changed.stdout, 'a.yaha\n');
    assert.equal(changed.status, 1);
    assert.equal(readFileSync(join(dir, 'a.yaha'), 'utf8'), '미이이야하   야하!\n');
    const clean = ura(['fmt', '--check', 'b.yaha'], '', dir);
    assert.equal(clean.stdout, '');
    assert.equal(clean.status, 0);
  });

  test('파일 없이 부르면 표준 입력을 정리해서 표준 출력으로 낸다', () => {
    const result = ura(['fmt'], '미이이야하    야하!!');
    assert.equal(result.stdout, '미이이야하 야하!!\n');
    assert.equal(result.status, 0);
  });

  test('문법 오류가 있는 파일은 알리고 나머지는 계속 정리한 뒤 1로 끝난다', () => {
    const dir = project('fmt-error', { 'a.yaha': '푸루 우 하!\n', 'b.yaha': '미이이야하   야하!\n' });
    const result = ura(['fmt', '.'], '', dir);
    assert.equal(result.stderr, "하아? 하아? (a.yaha 1줄 6칸) '하?'(으)로 닫아야 하는데 코드가 끝나 버렸어!\n");
    assert.equal(result.stdout, 'b.yaha\n');
    assert.equal(result.status, 1);
  });
});
