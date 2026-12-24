import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { check } from '../src/check.ts';
import { format } from '../src/format.ts';
import { run } from '../src/interpreter.ts';
import { LANGUAGE } from '../src/language.ts';
import type { Language } from '../src/language.ts';
import { Words } from '../src/words.ts';
import { STANDARD } from '../src/std.ts';
import { DICTIONARY } from '../web/src/dictionary.ts';
import { LESSONS } from '../web/src/lessons.ts';
import { meaning } from '../web/src/meaning.ts';
import { readShare, shareHash } from '../web/src/share.ts';
import { TOUR } from '../web/src/tour.ts';
import { notes } from '../scripts/release-notes.ts';
import pkg from '../package.json' with { type: 'json' };

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readme = read('README.md');
const changelog = read('CHANGELOG.md');
const examples = readdirSync(new URL('../examples/', import.meta.url), { withFileTypes: true })
  .filter((entry) => (entry.isDirectory() ? existsSync(new URL(`../examples/${entry.name}/main.yaha`, import.meta.url)) : entry.name.endsWith('.yaha')))
  .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
const id = (name: string) => name.replace(/\.yaha$|\/$/, '');

type Files = Record<string, string>;

function program(name: string): { source: string; files: Files } {
  if (!name.endsWith('/')) return { source: read(`examples/${name}`), files: {} };
  const files: Files = {};
  for (const file of readdirSync(new URL(`../examples/${name}`, import.meta.url))) files[file] = read(`examples/${name}${file}`);
  return { source: files['main.yaha'], files };
}

const FRAGMENTS = new Set<keyof Language>([
  'Number', 'Negative', 'AtomSuffix', 'FunctionPrefix', 'FunctionUnit', 'FunctionDeclSuffix', 'FunctionEndSuffix', 'FunctionCallSuffix',
]);
const KEYWORDS = (Object.keys(LANGUAGE) as (keyof Language)[]).filter((field) => !FRAGMENTS.has(field)).map((field) => LANGUAGE[field]);

function output(source: string, input = '', files: Files = {}): string {
  const chars = [...input].map((c) => c.codePointAt(0)!);
  let next = 0;
  let text = '';
  run(source, { write: (chunk) => { text += chunk; }, read: () => (next < chars.length ? chars[next++] : -1), load: (file) => files[file] ?? null });
  return text;
}

const shown = (source: string, input = '', files: Files = {}) => output(source, input, files).trimEnd().split('\n').join(', ');
const RESULT = /^(?:입력 `([^`]*)` )?→ (.+)$/;
const unescape = (text: string) => text.replace(/\\n/g, '\n');
const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean));
const codeSpans = (text: string) => [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);

type Fence = { lang: string; code: string; after: string; files: Files };

function fences(text: string): Fence[] {
  const lines = text.split('\n');
  const found: Fence[] = [];
  let files: Files = {};
  for (let k = 0; k < lines.length; k++) {
    const open = lines[k].match(/^```(\S*)$/);
    if (!open) continue;
    const start = k + 1;
    while (k + 1 < lines.length && lines[++k] !== '```');
    const code = lines.slice(start, k).join('\n') + '\n';
    if (open[1].endsWith('.yaha')) {
      files[open[1]] = code;
      continue;
    }
    const after = lines.slice(k + 1).find((line) => line.trim()) ?? '';
    found.push({ lang: open[1], code, after, files });
    files = {};
  }
  return found;
}

describe('버전과 바뀐 점', () => {
  test('package.json 버전의 내용이 CHANGELOG에 있다', () => {
    assert.ok(notes(changelog, pkg.version), `CHANGELOG.md에 ## [${pkg.version}] 항목이 필요합니다`);
  });

  test('CHANGELOG 맨 위는 다음 버전, 그다음이 지금 버전이다', () => {
    const headings = [...changelog.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    assert.equal(headings[0], '다음 버전');
    assert.match(headings[1], new RegExp(`^\\[${pkg.version.replace(/\./g, '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`));
  });

  test('버전마다 릴리스 링크가 있다', () => {
    for (const [, version] of changelog.matchAll(/^## \[([^\]]+)\]/gm)) {
      assert.ok(changelog.includes(`[${version}]: https://github.com/usagi-lang/fp-usagi/releases/tag/v${version}`), version);
    }
  });
});

describe('npm 패키지', () => {
  const source = (built: string) => built.replace(/^(?:\.\/)?lib\/(.+)\.(?:d\.ts|js)$/, 'src/$1.ts');

  test('bin과 exports가 빌드할 소스 파일과 짝이 맞는다', () => {
    const exported = pkg.exports['.'];
    assert.match(pkg.bin.ura, /^lib\//, 'bin 경로는 ./ 없이 적어야 npm publish가 고쳐 쓰지 않습니다');
    for (const built of [exported.default, exported.types]) assert.match(built, /^\.\/lib\//, built);
    for (const built of [pkg.bin.ura, exported.default, exported.types]) {
      assert.ok(existsSync(new URL(`../${source(built)}`, import.meta.url)), `${built}에 맞는 ${source(built)}가 필요합니다`);
    }
    assert.equal(source(pkg.bin.ura), 'src/cli.ts');
    assert.equal(source(exported.default), 'src/embed.ts');
    assert.equal(source(exported.types), 'src/embed.ts');
  });

  test('usagi-lang 조직의 공개 패키지로 올린다', () => {
    assert.equal(pkg.name, '@usagi-lang/fp-usagi');
    assert.equal(pkg.publishConfig.access, 'public');
    assert.ok(read('.github/workflows/release.yml').includes(`npm view "${pkg.name}@`), 'release.yml이 같은 패키지 이름으로 배포 여부를 확인해야 합니다');
    assert.ok(readme.includes(`npm install -g ${pkg.name}`), 'README에 설치 명령이 필요합니다');
  });

  test('main에 머지된 새 버전만 자동으로 배포한다', () => {
    const workflow = read('.github/workflows/release.yml');
    assert.match(workflow, /^on:\n  push:\n    branches: \[main\]\n/m);
    const [before, after] = workflow.split('gh release create');
    for (const step of ['pnpm test', 'pnpm typecheck', 'pnpm pack:check', "outputs.state == 'new'"]) assert.ok(before.includes(step), `태그를 만들기 전에 ${step}이 필요합니다`);
    assert.ok(after.includes('npm publish'));
    assert.ok(read('RELEASING.md').includes(`npm trust github ${pkg.name} --file release.yml --repo usagi-lang/fp-usagi --allow-publish`));
  });

  test('패키지에는 빌드 결과와 문서만 들어간다', () => {
    assert.deepEqual(pkg.files, ['lib', 'README.md', 'LICENSE', 'CHANGELOG.md']);
    assert.equal(pkg.scripts.prepack, 'npm run build');
    assert.ok(read('.gitignore').split('\n').includes('lib/'));
  });

  test('CLI는 자기 확장자에 맞는 워커 파일을 띄운다', () => {
    assert.ok(!/['"`]\.\/[\w-]+\.ts['"`]/.test(read('src/cli.ts').replace(/^import .*$/gm, '')), 'src/cli.ts가 .ts 파일 이름을 직접 적으면 빌드한 패키지에서 깨집니다');
  });
});

describe('문서', () => {
  test('모든 키워드가 플레이그라운드 사전에 있다', () => {
    const dictionary = new Set(DICTIONARY.flatMap((entry) => [...words(entry.word)]));
    for (const keyword of KEYWORDS) assert.ok(dictionary.has(keyword), keyword);
  });

  test('플레이그라운드가 모든 키워드의 뜻을 풀어 준다', () => {
    for (const keyword of KEYWORDS) {
      const text = meaning(keyword);
      assert.ok(text && !text.includes('아닌 단어'), keyword);
    }
  });

  test('표준 모듈의 코드는 이미 정리된 모양이다', () => {
    const usagi = new Words(LANGUAGE);
    for (const module of STANDARD) assert.equal(format(module.source, usagi), module.source, module.name);
  });

  test('모든 키워드가 README 사전에 있다', () => {
    const table = readme.slice(readme.indexOf('## 사전'), readme.indexOf('## 명세'));
    const spans = new Set(codeSpans(table).flatMap((span) => [...words(span)]));
    for (const keyword of KEYWORDS) assert.ok(spans.has(keyword), keyword);
  });

  test('README 코드에 적힌 결과가 실제 출력과 같다', () => {
    const samples = fences(readme).filter((fence) => fence.lang === '' && RESULT.test(fence.after));
    assert.ok(samples.length > 0);
    for (const { code, after, files } of samples) {
      const [, input = '', result] = after.match(RESULT)!;
      assert.equal(shown(code, unescape(input), files), result.replace(/`/g, ''), code);
    }
  });

  test('README 첫 예제의 출력이 맞다', () => {
    const [code, result] = fences(readme);
    assert.equal(result.lang, 'text');
    assert.equal(output(code.code), result.code);
  });
});

const tourFiles = (item: (typeof TOUR)[number]): Files => Object.fromEntries((item.modules ?? []).map((module) => [module.name, module.code]));

describe('문법 페이지', () => {
  test('예제에 적힌 결과가 실제 출력과 같다', () => {
    for (const item of TOUR) assert.equal(shown(item.code, item.input, tourFiles(item)), item.result, item.title);
  });

  test('예제는 경고 없이 돌고, 검사에서도 문제가 없고, 이미 정리된 모양이다', () => {
    const usagi = new Words(LANGUAGE);
    for (const item of TOUR) {
      const files = tourFiles(item);
      assert.deepEqual(warned(item.code, item.input, files), [], item.title);
      assert.deepEqual(check(item.code, usagi, { load: (file) => files[file] ?? null }), [], item.title);
      for (const code of [item.code, ...Object.values(files)]) assert.equal(format(code, usagi), code, item.title);
    }
  });

  test('예제마다 주소가 겹치지 않고, 이어지는 레슨이 있다', () => {
    assert.equal(new Set(TOUR.map((item) => item.id)).size, TOUR.length);
    for (const item of TOUR) {
      assert.match(item.id, /^[a-z-]+$/);
      assert.ok(LESSONS.some((lesson) => lesson.id === item.lesson), `${item.title}: ${item.lesson}`);
    }
  });

  test('예전 둘러보기 번호 주소는 같은 예제로 간다', () => {
    assert.equal(TOUR.length, 30);
    assert.equal(TOUR[0].id, 'numbers');
    assert.equal(TOUR[13].id, 'list-functions');
    assert.equal(TOUR[29].id, 'stepping');
  });

  test('공유 링크는 코드와 파일과 입력을 그대로 되살린다', () => {
    const one = { files: [['공유된 코드.yaha', '미이이야하 야하!!!\n']] as [string, string][], input: '' };
    const many = { files: [['main.yaha', '야푸푸푸푸푸 우라랏\n'], ['우라랏.yaha', '푸루야 우\n']] as [string, string][], input: '하치와레\n우사기\n' };
    assert.deepEqual(readShare(`#${shareHash(one)}`), one);
    assert.deepEqual(readShare(`#${shareHash(many)}`), many);
    assert.match(shareHash(one), /^c=[\w-]+$/);
    assert.equal(readShare('#c=%%%'), null);
    assert.equal(readShare('#f=bm90IGpzb24'), null);
    assert.equal(readShare('#docs'), null);
  });
});

describe('웹 페이지', () => {
  for (const path of ['', 'tutorial/', 'docs/']) {
    const page = read(`web/${path}index.html`);
    const meta = (property: string) => page.match(new RegExp(`<meta (?:property|name)="${property}" content="([^"]+)"`))?.[1];

    test(`${path || '첫 화면'}: 링크 미리보기 카드 정보가 있다`, () => {
      for (const property of ['description', 'og:title', 'og:description', 'og:image', 'twitter:card']) assert.ok(meta(property), property);
      assert.equal(meta('og:url'), `${pkg.homepage}${path}`);
      assert.equal(page.match(/<link rel="canonical" href="([^"]+)"/)?.[1], meta('og:url'));
    });

    test(`${path || '첫 화면'}: 미리보기 그림 파일이 배포 폴더에 있다`, () => {
      const image = meta('og:image')!;
      assert.ok(image.startsWith(pkg.homepage), image);
      assert.ok(readdirSync(new URL('../web/public/', import.meta.url)).includes(image.slice(pkg.homepage.length)), image);
    });

    test(`${path || '첫 화면'}: 가져다 쓰는 조각 파일이 모두 있다`, () => {
      const names = [...page.matchAll(/<partial name="(\w+)"><\/partial>/g)].map((m) => m[1]);
      assert.ok(names.length > 0);
      for (const name of names) assert.ok(existsSync(new URL(`../web/partials/${name}.html`, import.meta.url)), name);
    });
  }

  test('레슨 개수가 튜토리얼 소개와 README에 맞게 적혀 있다', () => {
    const count = `레슨 ${LESSONS.length}개`;
    assert.ok(read('web/tutorial/index.html').includes(count), `튜토리얼 소개에 "${count}"가 필요합니다`);
    assert.ok(readme.includes(count), `README에 "${count}"가 필요합니다`);
  });
});

function warned(source: string, input = '', files: Files = {}): string[] {
  const chars = [...input].map((c) => c.codePointAt(0)!);
  let next = 0;
  const found: string[] = [];
  run(source, {
    write: () => {},
    read: () => (next < chars.length ? chars[next++] : -1),
    load: (file) => files[file] ?? null,
    warn: (warning) => found.push(warning.message),
  });
  return found;
}

describe('예제 목록', () => {
  test('모든 예제가 오류 없이 끝난다', () => {
    for (const name of examples) {
      const { source, files } = program(name);
      assert.doesNotThrow(() => output(source, '', files), name);
    }
  });

  test('예제와 문서의 코드는 경고 없이 돈다', () => {
    for (const name of examples) {
      const { source, files } = program(name);
      assert.deepEqual(warned(source, '', files), [], name);
      for (const [file, code] of Object.entries(files)) assert.deepEqual(warned(code, '', files), [], `${name}${file}`);
    }
    for (const { code, after, files } of fences(readme).filter((fence) => fence.lang === '')) {
      assert.deepEqual(warned(code, unescape(after.match(RESULT)?.[1] ?? ''), files), [], code);
      for (const [file, module] of Object.entries(files)) assert.deepEqual(warned(module, '', files), [], file);
    }
  });

  test('예제와 문서의 코드는 이미 정리된 모양이다', () => {
    const usagi = new Words(LANGUAGE);
    const tidy = (code: string, label: string) => assert.equal(format(code, usagi), code, label);
    for (const name of examples) {
      const { source, files } = program(name);
      tidy(source, name);
      for (const [file, code] of Object.entries(files)) tidy(code, `${name}${file}`);
    }
    for (const { code, files } of fences(readme).filter((fence) => fence.lang === '')) {
      tidy(code, code);
      for (const [file, module] of Object.entries(files)) tidy(module, file);
    }
  });

  test('예제와 문서와 표준 모듈의 코드는 검사에서 문제가 없다', () => {
    const usagi = new Words(LANGUAGE);
    const clean = (code: string, files: Files, label: string) => assert.deepEqual(check(code, usagi, { load: (file) => files[file] ?? null }), [], label);
    for (const name of examples) {
      const { source, files } = program(name);
      clean(source, files, name);
    }
    for (const { code, files } of fences(readme).filter((fence) => fence.lang === '')) clean(code, files, code);
    for (const module of STANDARD) clean(module.source, {}, module.name);
  });

  test('모든 예제가 플레이그라운드 목록에 있다', () => {
    const list = read('web/src/examples.ts');
    for (const name of examples) assert.ok(list.includes(`id: '${id(name)}'`), name);
  });

  test('모든 예제가 README 예제 표에 있다', () => {
    for (const name of examples) assert.ok(readme.includes(`[${name}](examples/${name})`), name);
  });

  test('README의 예제 개수가 맞다', () => {
    assert.ok(readme.includes(`예제 ${examples.length}개`), `README 구조에 "예제 ${examples.length}개"가 필요합니다`);
  });
});
