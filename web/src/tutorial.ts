import { escape, paintWords, prose } from './highlight.ts';
import { judge } from './judge.ts';
import { keywordEntry, kinds } from './keywords.ts';
import type { Attempt, Program } from './judge.ts';
import { CHAPTERS, LESSONS, MOVED, STEP_FROM, answerModules, lessonCode, startModules } from './lessons.ts';
import type { Lesson, Module } from './lessons.ts';
import { dropdown } from './menu.ts';
import { Runner } from './runner.ts';
import { allowSteps, byId, files, insert, load, setStatus, setup, source, stdin } from './studio.ts';
import type { File } from './studio.ts';
import './tutorial.css';

type Draft = { start: string[]; files: string[] };
type Saved = { last: string; done: string[]; code: Record<string, Draft> };

const article = byId('lesson');
const verdict = byId('verdict');
const contents = byId('contents-panel');
const previous = byId<HTMLAnchorElement>('previous');
const next = byId<HTMLAnchorElement>('next');
const solveButton = byId<HTMLButtonElement>('solve');

const KEY = 'usagi-lang:tutorial';
const MISSING = '이 레슨에 있는 파일만 불러올 수 있어';
const stepFrom = LESSONS.findIndex((item) => item.id === STEP_FROM);
const chapterOf = (item: Lesson) => CHAPTERS.find((chapter) => chapter.lessons.includes(item))!;
const checker = new Runner();
const FIRST = new Map<string, Lesson>();
for (const item of LESSONS) for (const kind of kinds(lessonCode(item))) if (!FIRST.has(kind)) FIRST.set(kind, item);
const closeContents = dropdown(byId<HTMLButtonElement>('contents'), contents);

const saved = read();
const done = new Set(saved.done);
let lesson = LESSONS[0];
let mine: File[] | null = null;
let ran: Program | null = null;
let turn = 0;
let hinted = 0;

function read(): Saved {
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
  const draft = (value: unknown): value is Draft => typeof value === 'object' && value !== null && strings((value as Draft).start) && strings((value as Draft).files);
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return {
      last: typeof data?.last === 'string' ? data.last : '',
      done: strings(data?.done) ? data.done.filter((id) => LESSONS.some((item) => item.id === id)) : [],
      code: Object.fromEntries(Object.entries(data?.code ?? {}).filter(([, code]) => draft(code))),
    };
  } catch {
    return { last: '', done: [], code: {} };
  }
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ last: lesson.id, done: [...done], code: saved.code } satisfies Saved));
  } catch {}
}

const asFiles = (code: string, modules: Module[]): File[] => [
  { name: modules.length ? 'main.yaha' : `${lesson.title}.yaha`, source: code },
  ...modules.map((module) => ({ name: module.name, source: module.code })),
];
const startFiles = () => asFiles(lesson.start, startModules(lesson));

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((text, i) => text === b[i]);

function savedFiles(): File[] {
  const list = startFiles();
  const draft = saved.code[lesson.id];
  const fresh = !draft || !sameList(draft.start, list.map((file) => file.source)) || draft.files.length !== list.length;
  return fresh ? list : list.map((file, i) => ({ ...file, source: draft.files[i] }));
}

function changed(): void {
  if (mine) return;
  const start = startFiles().map((file) => file.source);
  const now = files.map((file) => file.source);
  if (sameList(start, now)) delete saved.code[lesson.id];
  else saved.code[lesson.id] = { start, files: now };
  save();
}

function attempt({ source: code, modules, input }: Program): Promise<Attempt> {
  return new Promise((resolve) => {
    let output = '';
    checker.run(
      { source: code, input, modules: modules.map((module) => [module.name, module.code]), missing: MISSING },
      {
        out: (text) => (output += text),
        warn: () => {},
        peek: () => {},
        done: () => resolve({ output }),
        error: (error) => resolve({ output, error }),
      },
    );
  });
}

function clearVerdict(): void {
  turn++;
  checker.stop();
  verdict.replaceChildren();
  delete verdict.dataset.pass;
}

function started(): void {
  clearVerdict();
  const [main, ...modules] = files;
  ran = { source: main.source, modules: modules.map((file) => ({ name: file.name, code: file.source })), input: stdin.value };
}

async function finished(output: string): Promise<void> {
  const mark = turn;
  const result = await judge(lesson, ran!, { output }, attempt);
  if (mark !== turn) return;
  verdict.dataset.pass = String(result.pass);
  const basis = ran!.input === (lesson.input ?? '') ? '' : '처음 입력으로 확인했습니다. ';
  if (!result.pass) {
    verdict.innerHTML = `<p>${basis}${prose(result.reason)}</p>`;
    return;
  }
  done.add(lesson.id);
  save();
  renderNav();
  const after = LESSONS[LESSONS.indexOf(lesson) + 1];
  const all = done.size === LESSONS.length;
  verdict.innerHTML =
    `<p><strong>야하!</strong> ${basis}${all ? `레슨 ${LESSONS.length}개를 모두 통과했습니다.` : '통과했습니다.'}</p>` +
    (after && !all ? `<a class="primary small" href="#${after.id}">다음: ${escape(after.title)}</a>` : '<a class="primary small" href="../">플레이그라운드로 가기</a>');
}

function link(anchor: HTMLAnchorElement, target: Lesson | undefined): void {
  if (target) {
    anchor.href = `#${target.id}`;
    anchor.title = target.title;
  } else {
    anchor.removeAttribute('href');
    anchor.removeAttribute('title');
  }
  anchor.setAttribute('aria-disabled', String(!target));
}

function renderNav(): void {
  const index = LESSONS.indexOf(lesson);
  link(previous, LESSONS[index - 1]);
  link(next, LESSONS[index + 1]);
  byId('crumb-chapter').textContent = chapterOf(lesson).title;
  byId('crumb-title').textContent = lesson.title;
  byId('progress').textContent = `통과 ${done.size} / ${LESSONS.length}`;
  contents.innerHTML = CHAPTERS.map(
    (chapter) =>
      `<section><h2>${escape(chapter.title)}</h2><ol>${chapter.lessons
        .map(
          (item) =>
            `<li><a class="menu-item" href="#${item.id}"${item === lesson ? ' aria-current="page"' : ''}><span>${escape(item.title)}</span>${done.has(item.id) ? '<span class="done">통과</span>' : ''}</a></li>`,
        )
        .join('')}</ol></section>`,
  ).join('');
}

const attribute = (text: string) => escape(text).replace(/"/g, '&quot;');

function keywordList(): string {
  const list = kinds(lessonCode(lesson));
  const fresh = list.filter((kind) => FIRST.get(kind) === lesson);
  return [...fresh, ...list.filter((kind) => !fresh.includes(kind))]
    .map((kind) => {
      const entry = keywordEntry(kind)!;
      const first = FIRST.get(kind)!;
      const where =
        first === lesson
          ? '<span class="fresh">새 키워드</span>'
          : `<a class="learned" href="#${first.id}" title="이 키워드를 배운 레슨">${escape(first.title)}</a>`;
      return `<li><button type="button" class="keyword" data-snippet="${attribute(entry.snippet)}" title="편집기에 넣기"><code>${paintWords(entry.word)}</code><span class="meaning">${prose(entry.meaning)}</span></button>${where}</li>`;
    })
    .join('');
}

function renderHints(): void {
  byId('hints').innerHTML = lesson.hints
    .slice(0, hinted)
    .map((hint) => `<li>${prose(hint)}</li>`)
    .join('');
  const button = byId<HTMLButtonElement>('hint');
  button.hidden = hinted >= lesson.hints.length;
  button.textContent = lesson.hints.length > 1 ? `힌트 보기 (${hinted + 1}/${lesson.hints.length})` : '힌트 보기';
}

function renderLesson(): void {
  const index = LESSONS.indexOf(lesson);
  const before = LESSONS[index - 1];
  const after = LESSONS[index + 1];
  article.innerHTML = `
    <h1 tabindex="-1">${escape(lesson.title)}</h1>
    ${lesson.text.map((text) => `<p>${prose(text)}</p>`).join('')}
    <section class="task">
      <h2>해 보기</h2>
      <p>${prose(lesson.task)}</p>
      <h2>목표 출력</h2>
      <pre>${escape(lesson.goal)}</pre>
      <ol id="hints" class="hints"></ol>
      <button id="hint" class="hint" type="button"></button>
    </section>
    <section class="keywords" aria-labelledby="keywords-title">
      <div class="keywords-head">
        <h2 id="keywords-title">이 레슨의 키워드</h2>
        <a href="../docs/#keywords">전체 키워드</a>
      </div>
      <ul>${keywordList()}</ul>
    </section>
    <nav class="lesson-foot" aria-label="앞뒤 레슨">
      ${before ? `<a href="#${before.id}">← ${escape(before.title)}</a>` : '<span></span>'}
      ${after ? `<a href="#${after.id}">${escape(after.title)} →</a>` : '<a href="../">플레이그라운드 →</a>'}
    </nav>`;
  renderHints();
  article.scrollTop = 0;
}

function showAnswer(on: boolean): void {
  solveButton.textContent = on ? '내 코드로' : '정답 보기';
  solveButton.setAttribute('aria-pressed', String(on));
}

function open(id: string, focus: boolean): void {
  lesson = LESSONS.find((item) => item.id === (MOVED[id] ?? id)) ?? LESSONS[0];
  mine = null;
  hinted = 0;
  clearVerdict();
  closeContents();
  showAnswer(false);
  document.title = `${lesson.title} · 우사기랭 튜토리얼`;
  byId('panel-input').hidden = lesson.input === undefined;
  allowSteps(LESSONS.indexOf(lesson) >= stepFrom);
  renderNav();
  renderLesson();
  load(savedFiles(), lesson.input ?? '');
  setStatus('준비됨', 'idle');
  window.scrollTo(0, 0);
  if (focus) article.querySelector('h1')!.focus({ preventScroll: true });
}

function reset(): void {
  mine = null;
  clearVerdict();
  showAnswer(false);
  load(startFiles(), lesson.input ?? '');
  setStatus('처음 코드로 되돌렸습니다', 'idle');
  source.focus({ preventScroll: true });
}

function solve(): void {
  clearVerdict();
  if (mine) {
    const list = mine;
    mine = null;
    showAnswer(false);
    load(list);
    setStatus('내 코드로 돌아왔습니다', 'idle');
    return;
  }
  mine = files.map((file) => ({ ...file }));
  showAnswer(true);
  load(asFiles(lesson.answer, answerModules(lesson)), lesson.input ?? '');
  setStatus('정답을 열었습니다. 실행해서 확인해 보세요', 'idle');
}

function stepped(on: boolean): void {
  byId('panel-step').hidden = !on;
  verdict.hidden = on;
}

setup({ missing: MISSING, changed, stepped, started, finished });
byId('reset').addEventListener('click', reset);
solveButton.addEventListener('click', solve);
contents.addEventListener('click', closeContents);
article.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('#hint')) {
    hinted++;
    renderHints();
    const shown = article.querySelectorAll('#hints li');
    shown[shown.length - 1]?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const keyword = target.closest<HTMLButtonElement>('.keyword');
  if (keyword) insert(keyword.dataset.snippet!);
});
const settle = () => {
  if (location.hash.slice(1) !== lesson.id) history.replaceState(null, '', `#${lesson.id}`);
};
window.addEventListener('hashchange', () => {
  open(location.hash.slice(1), true);
  settle();
});
open(location.hash.slice(1) || saved.last, false);
settle();
