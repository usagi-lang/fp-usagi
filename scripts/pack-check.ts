import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };

type Packed = { filename: string; size: number; files: { path: string }[] };

const root = fileURLToPath(new URL('..', import.meta.url));
const shell = process.platform === 'win32';
const lines = (...rows: string[]) => rows.join('\n') + '\n';

function npm(args: string[], cwd: string): string {
  return execFileSync('npm', args, { cwd, encoding: 'utf8', shell, stdio: ['ignore', 'pipe', 'pipe'] });
}

function ura(args: string[], cwd: string): string {
  return npm(['exec', '--offline', '--', 'ura', ...args], cwd);
}

function expected(): string[] {
  const modules = readdirSync(join(root, 'src')).filter((file) => file.endsWith('.ts'));
  const built = modules.flatMap((file) => [`lib/${file.replace(/\.ts$/, '.js')}`, `lib/${file.replace(/\.ts$/, '.d.ts')}`]);
  return [...built, 'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json'].sort();
}

const work = mkdtempSync(join(tmpdir(), 'usagi-pack-'));
try {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', work], root)) as Packed[];
  const files = packed.files.map((file) => file.path).sort();
  const want = expected();
  const extra = files.filter((file) => !want.includes(file));
  const missing = want.filter((file) => !files.includes(file));
  assert.deepEqual({ extra, missing }, { extra: [], missing: [] }, '패키지 파일 목록이 다릅니다. lib/에 지난 빌드의 파일이 남아 있다면 lib/을 지우고 다시 실행하세요.');

  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'pack-check', private: true, type: 'module' }));
  npm(['install', '--offline', '--no-audit', '--no-fund', join(work, packed.filename)], app);

  assert.equal(ura(['--version'], app).trim(), pkg.version, 'ura --version');

  writeFileSync(join(app, '우랏.yaha'), lines('우라-야하! 하아! 우', '푸루야 푸리리릿 우 우', '하아?', '', '푸루야 유후 하아 우이'));
  writeFileSync(join(app, 'main.yaha'), lines('미야아아 유후 우 야 야푸푸푸푸푸 우랏', '미이이야하 우- 야하!!!!!!!'));
  assert.equal(ura(['main.yaha'], app), '49\n', 'ura main.yaha');
  assert.equal(ura(['check', 'main.yaha'], app), '', 'ura check main.yaha');

  writeFileSync(
    join(app, 'host.js'),
    lines(
      `import { Session, check, show, toValue } from '${pkg.name}';`,
      "const source = '우라-야하! 하아! 우 우라\\n푸루야 푸릿 우 우라\\n하아?\\n\\n푸루야 하아\\n';",
      'let text = "";',
      'const session = new Session({ write: (chunk) => { text += chunk; }, read: () => -1 });',
      'const add = session.run(source, "add.yaha");',
      'console.log(show(session.invoke(add, [toValue(40), toValue(2)])), check(source).length);',
    ),
  );
  assert.equal(execFileSync(process.execPath, ['host.js'], { cwd: app, encoding: 'utf8' }), '42 0\n', `import from ${pkg.name}`);

  writeFileSync(
    join(app, 'types.ts'),
    lines(
      `import { Session, toValue } from '${pkg.name}';`,
      `import type { Func, Value } from '${pkg.name}';`,
      'const session = new Session({ write: () => {}, read: () => -1 });',
      "const fn = session.run('푸루야 이 푸릿\\n') as Func;",
      'const result: Value = session.invoke(fn, [toValue(1), toValue(2)]);',
      'export { result };',
    ),
  );
  writeFileSync(
    join(app, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext', target: 'es2022', lib: ['es2022'], types: [], strict: true, noEmit: true }, include: ['types.ts'] }),
  );
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', app], { encoding: 'utf8' });

  console.log(`패키지 확인 통과: ${packed.filename} (파일 ${files.length}개, ${(packed.size / 1024).toFixed(1)}kB)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
