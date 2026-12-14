import './style.css';
import { encodeNumber, encodeText } from '../../src/encode.ts';
import { DICTIONARY, TOUR } from './docs.ts';
import { EXAMPLES } from './examples.ts';
import type { Example } from './examples.ts';
import { escape, highlight, inline } from './highlight.ts';
import type { Mark } from './highlight.ts';
import { meaning } from './meaning.ts';
import { check } from '../../src/check.ts';
import type { Problem } from '../../src/check.ts';
import { Runner } from './runner.ts';
import { UsagiError, place, told } from '../../src/error.ts';
import { format } from '../../src/format.ts';
import type { Pos, Step } from '../../src/error.ts';
import { LANGUAGE } from '../../src/language.ts';
import { Words } from '../../src/words.ts';
import { version } from '../../package.json';

type State = 'idle' | 'busy' | 'ok' | 'error';
type File = { name: string; source: string };
type Draft = { source: string; name: string; input: string; modules?: [string, string][] };

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const source = byId<HTMLTextAreaElement>('source');
const painted = byId<HTMLElement>('highlight');
const layer = painted.parentElement as HTMLElement;
const gutter = byId<HTMLPreElement>('gutter');
const fileList = byId<HTMLElement>('files');
const addButton = byId<HTMLButtonElement>('file-add');
const picker = byId<HTMLSelectElement>('example');
const runButton = byId<HTMLButtonElement>('run');
const tidyButton = byId<HTMLButtonElement>('tidy');
const shareButton = byId<HTMLButtonElement>('share');
const output = byId<HTMLPreElement>('output');
const stdin = byId<HTMLTextAreaElement>('stdin');
const status = byId<HTMLElement>('status');
const cursor = byId<HTMLElement>('cursor');
const numberInput = byId<HTMLInputElement>('num-input');
const numberOutput = byId<HTMLElement>('num-output');
const numberInsert = byId<HTMLButtonElement>('num-insert');
const textInput = byId<HTMLTextAreaElement>('text-input');
const wordHelp = byId<HTMLElement>('word-help');
const problemButton = byId<HTMLButtonElement>('problems');

byId<HTMLElement>('version').textContent = `우사기랭 ${version}`;

const DRAFT_KEY = 'usagi-lang:draft';
const runner = new Runner();
const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const runKey = mac ? '⌘↵' : 'Ctrl ↵';
const tidyKey = mac ? '⇧⌥F' : 'Shift+Alt+F';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const words = new Words(LANGUAGE);

let files: File[] = [{ name: 'main.yaha', source: '' }];
let active = 0;
let mark: Mark | null = null;
let warnings = 0;
let problems: Problem[] = [];
let checkTimer = 0;

const fileOf = (pos: Pos) => pos.file ?? files[0].name;
const known = (pos: Pos) => files.some((file) => file.name === fileOf(pos));
const moduleName = (index: number) => `${words.atomName(index)}.yaha`;
const isPairs = (value: unknown): value is [string, string][] =>
  Array.isArray(value) && value.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === 'string'));

function render(): void {
  const shown = mark && fileOf(mark) === files[active].name ? mark : null;
  const found: Mark[] = problems.map((problem) => ({ ...problem.pos, kind: problem.kind === 'error' ? 'check-error' : 'check-warn' }));
  painted.innerHTML = highlight(source.value, shown ? [...found, shown] : found);
  const lines = new Map<number, string>();
  for (const item of found) if (lines.get(item.line) !== 'check-error') lines.set(item.line, item.kind);
  if (shown) lines.set(shown.line, shown.kind);
  const count = source.value.split('\n').length;
  gutter.innerHTML = Array.from({ length: count }, (_, i) => {
    const kind = lines.get(i + 1);
    return kind ? `<span class="mark ${kind}">${i + 1}</span>` : String(i + 1);
  }).join('\n');
  syncScroll();
}

function inspect(): void {
  window.clearTimeout(checkTimer);
  const file = files[active];
  const found = check(file.source, words, {
    file: active === 0 ? undefined : file.name,
    load: (name) => files.find((other) => other.name === name)?.source ?? null,
    missing: "편집기 위의 '+'로 파일을 더하면 돼",
  });
  problems = found.filter((problem) => fileOf(problem.pos) === file.name);
  const errors = problems.filter((problem) => problem.kind === 'error').length;
  const cautions = problems.length - errors;
  problemButton.hidden = problems.length === 0;
  problemButton.dataset.kind = errors ? 'error' : 'warn';
  problemButton.textContent = [errors ? `오류 ${errors}` : '', cautions ? `경고 ${cautions}` : ''].filter(Boolean).join(' · ');
  problemButton.setAttribute('aria-label', `${[errors ? `오류 ${errors}개` : '', cautions ? `경고 ${cautions}개` : ''].filter(Boolean).join(', ')}. 다음 문제로 가기`);
  render();
  explain();
}

function schedule(): void {
  window.clearTimeout(checkTimer);
  if (problems.length) {
    problems = [];
    problemButton.hidden = true;
  }
  checkTimer = window.setTimeout(inspect, 350);
}

function tokenAt(): { text: string; line: number; col: number } | null {
  const caret = source.selectionStart;
  const start = source.value.lastIndexOf('\n', caret - 1) + 1;
  const end = source.value.indexOf('\n', caret);
  const row = source.value.slice(start, end < 0 ? undefined : end);
  const code = row.split('#')[0];
  const at = caret - start;
  for (const m of code.matchAll(/\S+/g)) {
    if (m.index! <= at && at <= m.index! + m[0].length) return { text: m[0], line: source.value.slice(0, start).split('\n').length, col: m.index! + 1 };
  }
  return null;
}

const short = (message: string) => message.replace(/^(하아\?(?: 하아\?)?) \([^)]*\) /, '$1 ');

function explain(): void {
  const token = tokenAt();
  const problem = token && problems.find((item) => item.pos.line === token.line && item.pos.col === token.col);
  if (problem) {
    wordHelp.dataset.kind = problem.kind;
    wordHelp.textContent = short(problem.message);
    return;
  }
  delete wordHelp.dataset.kind;
  if (!token) {
    wordHelp.textContent = '';
    return;
  }
  const text = meaning(token.text);
  wordHelp.innerHTML = `<code>${escape(token.text)}</code> ${inline(text)}`;
}

function nextProblem(): void {
  if (!problems.length) return;
  const before = source.value.slice(0, source.selectionStart);
  const line = before.split('\n').length;
  const col = before.length - before.lastIndexOf('\n');
  const next = problems.find((item) => item.pos.line > line || (item.pos.line === line && item.pos.col > col)) ?? problems[0];
  goTo(next.pos);
}

function renderFiles(): void {
  fileList.replaceChildren(
    ...files.map((file, index) => {
      const item = document.createElement('span');
      item.className = 'file';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'file-name';
      button.textContent = file.name;
      if (index === active) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => {
        if (index !== active) open(index);
        source.focus();
      });
      item.append(button);
      if (index > 0) {
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'file-close';
        close.textContent = '×';
        close.title = `${file.name} 닫기`;
        close.setAttribute('aria-label', `${file.name} 닫기`);
        close.addEventListener('click', () => removeFile(index));
        item.append(close);
      }
      return item;
    }),
  );
}

function open(index: number): void {
  active = index;
  source.value = files[index].source;
  source.scrollTop = 0;
  source.scrollLeft = 0;
  source.setSelectionRange(0, 0);
  problems = [];
  renderFiles();
  inspect();
  updateCursor();
}

function addFile(): void {
  let index = 1;
  while (files.some((file) => file.name === moduleName(index))) index++;
  files.push({ name: moduleName(index), source: '' });
  open(files.length - 1);
  saveDraft();
  setStatus(`${moduleName(index)}를 만들었습니다. 맨 위에서 '${LANGUAGE.Return}'로 반환한 값을 '${LANGUAGE.Import} ${words.atomName(index)}'으로 불러옵니다`, 'idle');
  source.focus();
}

function removeFile(index: number): void {
  const file = files[index];
  if (file.source.trim() && !confirm(`${file.name}를 닫으면 코드가 사라집니다. 닫을까요?`)) return;
  files.splice(index, 1);
  if (mark && fileOf(mark) === file.name) mark = null;
  if (index === active) {
    open(index - 1);
  } else {
    if (index < active) active--;
    renderFiles();
  }
  saveDraft();
  setStatus(`${file.name}를 닫았습니다`, 'idle');
}

function setMark(next: Mark | null): void {
  if (mark === next) return;
  mark = next;
  render();
}

function goTo(pos: Pos): void {
  const index = files.findIndex((file) => file.name === fileOf(pos));
  if (index < 0) return;
  if (index !== active) open(index);
  const lines = source.value.split('\n');
  const line = Math.min(pos.line, lines.length);
  const text = lines[line - 1];
  const col = Math.min(pos.col - 1, text.length);
  const start = lines.slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0) + col;
  const token = text.slice(col).match(/^\S+/)?.[0] ?? '';
  source.focus({ preventScroll: true });
  source.setSelectionRange(start, start + token.length);
  const height = parseFloat(getComputedStyle(source).lineHeight) || 24;
  source.scrollTop = Math.max(0, (line - 1) * height - source.clientHeight / 3);
  syncScroll();
  updateCursor();
  source.closest('.editor-pane')?.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
}

function syncScroll(): void {
  layer.scrollTop = source.scrollTop;
  layer.scrollLeft = source.scrollLeft;
  gutter.scrollTop = source.scrollTop;
}

function updateCursor(): void {
  const before = source.value.slice(0, source.selectionStart);
  const line = before.split('\n').length;
  const column = [...before.slice(before.lastIndexOf('\n') + 1)].length + 1;
  cursor.textContent = `${line}줄 ${column}칸`;
  explain();
}

function saveDraft(): void {
  try {
    const [main, ...modules] = files;
    const draft: Draft = { source: main.source, name: main.name, input: stdin.value, modules: modules.map((file) => [file.name, file.source]) };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {}
}

function readDraft(): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null;
    return draft && typeof draft.source === 'string' && (draft.modules === undefined || isPairs(draft.modules)) ? draft : null;
  } catch {
    return null;
  }
}

function load(list: File[], input?: string): void {
  files = list.map((file) => ({ ...file }));
  if (input !== undefined) stdin.value = input;
  mark = null;
  open(0);
  saveDraft();
}

const withModules = (name: string, source: string, modules: [string, string][] = []): File[] => [
  { name, source },
  ...modules.map(([module, code]) => ({ name: module, source: code })),
];

function loadExample(example: Example): void {
  load(withModules(example.name, example.source, example.modules), example.input);
  setStatus(`${example.title} 예제를 열었습니다`, 'idle');
}

function insert(text: string): void {
  source.focus();
  if (!document.execCommand('insertText', false, text)) {
    source.setRangeText(text, source.selectionStart, source.selectionEnd, 'end');
    files[active].source = source.value;
    render();
    saveDraft();
  }
  updateCursor();
}

function setStatus(text: string, state: State): void {
  status.textContent = text;
  status.dataset.state = state;
}

function setRunning(running: boolean): void {
  runButton.dataset.running = String(running);
  runButton.querySelector('.label')!.textContent = running ? '중지' : '실행';
}

function append(text: string, kind: 'out' | 'warn' | 'error' | 'note'): HTMLSpanElement {
  const previous = output.textContent ?? '';
  const span = document.createElement('span');
  span.className = kind;
  span.textContent = kind !== 'out' && previous && !previous.endsWith('\n') ? `\n${text}` : text;
  output.append(span);
  output.scrollTop = output.scrollHeight;
  return span;
}

function addJump(box: HTMLSpanElement, pos: Pos): void {
  const jump = document.createElement('button');
  jump.type = 'button';
  jump.className = 'jump';
  jump.textContent = '그 자리로 가기';
  jump.addEventListener('click', () => goTo(pos));
  box.append(jump);
  output.scrollTop = output.scrollHeight;
}

function placeLink(pos: Pos): HTMLButtonElement {
  const link = document.createElement('button');
  link.type = 'button';
  link.className = 'place';
  link.textContent = place(pos);
  link.setAttribute('aria-label', `${place(pos).slice(1, -1)} 자리로 가기`);
  link.addEventListener('click', () => goTo(pos));
  return link;
}

function peek(text: string, pos: Pos): void {
  const line = document.createElement('span');
  line.className = 'peek';
  line.append(placeLink(pos), ` ${text}\n`);
  output.append(line);
  output.scrollTop = output.scrollHeight;
}

function addTrace(box: HTMLSpanElement, trace: Step[]): void {
  if (!trace.length) return;
  const list = document.createElement('span');
  list.className = 'trace';
  for (const step of trace) {
    const line = document.createElement('span');
    if (step.kind === 'gap') line.textContent = told(step);
    else if (!known(step.pos)) line.textContent = `${place(step.pos)} ${told(step)}`;
    else line.append(placeLink(step.pos), ` ${told(step)}`);
    list.append(line);
  }
  box.append(list);
  output.scrollTop = output.scrollHeight;
}

function caution(message: string, pos: Pos): void {
  warnings++;
  addJump(append(message, 'warn'), pos);
  if (!mark) setMark({ ...pos, kind: 'warn' });
}

function fail(message: string, pos: Pos | undefined, trace: Step[] = []): void {
  const box = append(message, 'error');
  const steps = trace.flatMap((step) => (step.kind === 'gap' ? [] : [step.pos]));
  const anchor = pos && known(pos) ? pos : steps.find(known);
  if (!anchor) {
    addTrace(box, trace);
    setStatus('하아? 오류가 났습니다', 'error');
    return;
  }
  addJump(box, anchor);
  addTrace(box, trace);
  mark = { ...anchor, kind: 'error' };
  const index = files.findIndex((file) => file.name === fileOf(anchor));
  if (index >= 0 && index !== active) open(index);
  else render();
  setStatus(`하아? ${anchor.file ? `${anchor.file} ` : ''}${anchor.line}줄 ${anchor.col}칸에서 오류가 났습니다`, 'error');
}

function settle(before: string, caret: number, after: string): number {
  const seen = before.slice(0, caret).replace(/\s/g, '').length;
  const ahead = /\S/.test(before[caret] ?? '');
  if (!ahead && seen === 0) return 0;
  let count = 0;
  for (let i = 0; i < after.length; i++) {
    if (/\s/.test(after[i])) continue;
    if (ahead && count === seen) return i;
    if (!ahead && count === seen - 1) return i + 1;
    count++;
  }
  return after.length;
}

function tidy(): void {
  const before = source.value;
  let after: string;
  try {
    after = format(before, words, active === 0 ? undefined : files[active].name);
  } catch (err) {
    if (!(err instanceof UsagiError)) throw err;
    fail(err.message, err.pos);
    return;
  }
  if (after === before) {
    setStatus('이미 정리되어 있습니다', 'idle');
    return;
  }
  const caret = source.selectionStart;
  const top = source.scrollTop;
  source.focus();
  source.select();
  insert(after);
  const next = settle(before, caret, after);
  source.setSelectionRange(next, next);
  source.scrollTop = top;
  syncScroll();
  updateCursor();
  setStatus('코드를 정리했습니다', 'ok');
}

const elapsed = (ms: number) => (ms < 1 ? '1ms 안에' : ms < 1000 ? `${Math.round(ms)}ms 만에` : `${(ms / 1000).toFixed(2)}초 만에`);

function run(): void {
  if (runner.running) {
    runner.stop();
    setRunning(false);
    setStatus('실행을 멈췄습니다', 'idle');
    return;
  }
  output.replaceChildren();
  setMark(null);
  warnings = 0;
  setRunning(true);
  setStatus('실행 중…', 'busy');
  const [main, ...modules] = files;
  runner.run(main.source, stdin.value, modules.map((file) => [file.name, file.source]), {
    out: (text) => append(text, 'out'),
    warn: caution,
    peek,
    done: (ms) => {
      setRunning(false);
      if (!output.textContent) append('출력이 없습니다.', 'note');
      setStatus(`야하! ${elapsed(ms)} 끝났습니다${warnings ? `. 경고가 ${warnings}개 있습니다` : ''}`, 'ok');
    },
    error: (message, _ms, pos, trace) => {
      setRunning(false);
      fail(message, pos, trace);
    },
  });
}

function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(data: string): string | null {
  try {
    const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

function readShared(): File[] | null {
  const data = location.hash.slice(3);
  if (location.hash.startsWith('#c=')) {
    const text = fromBase64Url(data);
    return text === null ? null : [{ name: '공유된 코드.yaha', source: text }];
  }
  if (!location.hash.startsWith('#f=')) return null;
  try {
    const pairs: unknown = JSON.parse(fromBase64Url(data) ?? 'null');
    return isPairs(pairs) && pairs.length > 0 ? pairs.map(([name, text]) => ({ name, source: text })) : null;
  } catch {
    return null;
  }
}

async function share(): Promise<void> {
  const url = new URL(location.href);
  url.hash =
    files.length === 1 ? `c=${toBase64Url(files[0].source)}` : `f=${toBase64Url(JSON.stringify(files.map((file) => [file.name, file.source])))}`;
  history.replaceState(null, '', url);
  try {
    await navigator.clipboard.writeText(url.href);
    setStatus('공유 링크를 복사했습니다', 'ok');
  } catch {
    setStatus('주소창의 링크를 복사해서 공유하세요', 'idle');
  }
}

function setupTabs(): void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const select = (tab: HTMLButtonElement) => {
    for (const t of tabs) {
      const selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
      byId(t.getAttribute('aria-controls')!).hidden = !selected;
    }
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });
}

function setupDictionary(): void {
  const list = byId<HTMLUListElement>('dict');
  for (const entry of DICTIONARY) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'entry';
    button.innerHTML = `<code>${highlight(entry.word).trimEnd()}</code><span>${inline(entry.meaning)}</span>`;
    button.setAttribute('aria-label', `${entry.word} 넣기, ${entry.meaning.replace(/`/g, '')}`);
    button.addEventListener('click', () => insert(entry.snippet));
    item.append(button);
    list.append(item);
  }
}

function setupTools(): void {
  const valid = () => /^-?\d+$/.test(numberInput.value.trim());
  numberInput.addEventListener('input', () => {
    const ok = valid();
    numberOutput.innerHTML = ok ? highlight(encodeNumber(BigInt(numberInput.value.trim()))).trimEnd() : '';
    numberOutput.dataset.empty = String(!ok);
    numberInsert.disabled = !ok;
  });
  numberInsert.addEventListener('click', () => {
    if (valid()) insert(encodeNumber(BigInt(numberInput.value.trim())));
  });
  byId<HTMLButtonElement>('text-make').addEventListener('click', () => {
    if (!textInput.value) {
      textInput.focus();
      return;
    }
    load([{ name: '문자열.yaha', source: encodeText(textInput.value) }]);
    setStatus('문자열을 출력하는 프로그램을 만들었습니다', 'ok');
    source.focus();
  });
}

function sample(code: string, name: string): string {
  const caption = name ? `<p class="sample-name">${escape(name)}</p>` : '';
  return `${caption}<pre class="sample"><code>${highlight(code.trimEnd()).trimEnd()}</code></pre>`;
}

function setupTour(): void {
  const tour = byId<HTMLElement>('tour');
  const toc = byId<HTMLOListElement>('toc');
  TOUR.forEach((lesson, index) => {
    const id = `lesson-${index + 1}`;
    const article = document.createElement('article');
    article.className = 'lesson';
    article.id = id;
    article.innerHTML = `
      <h3><span class="index">${String(index + 1).padStart(2, '0')}</span>${escape(lesson.title)}</h3>
      <p>${inline(lesson.text)}</p>
      ${(lesson.modules ?? []).map((module) => sample(module.code, module.name)).join('')}
      ${sample(lesson.code, lesson.modules ? `${lesson.title}.yaha` : '')}
      <div class="lesson-foot">
        <span class="result">${lesson.input ? `입력 <code>${escape(lesson.input.replace(/\n/g, '↵'))}</code> · ` : ''}결과 <code>${escape(lesson.result)}</code></span>
        <button type="button" class="ghost small">편집기에서 열기</button>
      </div>`;
    article.querySelector('button')!.addEventListener('click', () => {
      load(withModules(`${lesson.title}.yaha`, lesson.code, lesson.modules?.map((module) => [module.name, module.code])), lesson.input ?? '');
      setStatus(`'${lesson.title}' 코드를 열었습니다`, 'idle');
      window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      source.focus({ preventScroll: true });
    });
    tour.append(article);
    const link = document.createElement('li');
    link.innerHTML = `<a href="#${id}">${escape(lesson.title)}</a>`;
    toc.append(link);
  });
}

function setupExamples(): void {
  for (const example of EXAMPLES) {
    const option = document.createElement('option');
    option.value = example.id;
    option.textContent = example.title;
    picker.append(option);
  }
  picker.addEventListener('change', () => {
    const example = EXAMPLES.find((e) => e.id === picker.value);
    if (example) loadExample(example);
    picker.value = '';
    source.focus();
  });
}

function start(): void {
  byId('run-key').textContent = runKey;
  byId('run-hint').textContent = runKey;
  tidyButton.title = `코드 모양 정리 (${tidyKey})`;
  setupExamples();
  setupTabs();
  setupDictionary();
  setupTools();
  setupTour();

  source.addEventListener('input', () => {
    files[active].source = source.value;
    mark = null;
    schedule();
    render();
    updateCursor();
    saveDraft();
  });
  source.addEventListener('scroll', syncScroll);
  for (const name of ['keyup', 'click', 'select', 'focus']) source.addEventListener(name, updateCursor);
  source.addEventListener('keydown', (event) => {
    if (event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      insert('  ');
    }
    if (event.shiftKey && event.altKey && !event.metaKey && !event.ctrlKey && event.code === 'KeyF') {
      event.preventDefault();
      tidy();
    }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      run();
    }
  });
  stdin.addEventListener('input', saveDraft);
  runButton.addEventListener('click', run);
  tidyButton.addEventListener('click', tidy);
  problemButton.addEventListener('click', nextProblem);
  addButton.addEventListener('click', addFile);
  shareButton.addEventListener('click', share);
  byId<HTMLButtonElement>('clear').addEventListener('click', () => {
    output.replaceChildren();
    setStatus('출력을 지웠습니다', 'idle');
  });

  const shared = readShared();
  const draft = readDraft();
  if (shared) {
    load(shared);
    setStatus('공유된 코드를 열었습니다', 'idle');
  } else if (draft) {
    load(withModules(draft.name || 'main.yaha', draft.source, draft.modules), draft.input);
  } else {
    loadExample(EXAMPLES[0]);
    setStatus('준비됨', 'idle');
  }
}

start();
