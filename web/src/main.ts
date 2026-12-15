import './style.css';
import { encodeNumber, encodeText } from '../../src/encode.ts';
import { DICTIONARY, TOUR } from './docs.ts';
import { EXAMPLES } from './examples.ts';
import type { Example } from './examples.ts';
import { escape, highlight, inline, paintLine, paintLines } from './highlight.ts';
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
import { ARM, CUT, END, ERROR, LIMIT, RETURN } from '../../src/trace.ts';
import type { Entry, Timeline, View } from '../../src/trace.ts';
import { version } from '../../package.json';

type State = 'idle' | 'busy' | 'ok' | 'error';
type File = { name: string; source: string };
type Draft = { source: string; name: string; input: string; modules?: [string, string][] };
type Stepping = { t: Timeline; at: number; first: number; shown: number; final: HTMLElement | null; view: View | null; tab: HTMLButtonElement | null };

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
const editorPane = source.closest('.editor-pane') as HTMLElement;
const band = byId<HTMLElement>('band');
const stepButton = byId<HTMLButtonElement>('step');
const stepbar = byId<HTMLElement>('stepbar');
const stepRange = byId<HTMLInputElement>('step-range');
const stepCount = byId<HTMLElement>('step-count');
const stepBack = byId<HTMLButtonElement>('step-back');
const stepNext = byId<HTMLButtonElement>('step-next');
const stepOver = byId<HTMLButtonElement>('step-over');
const stepOut = byId<HTMLButtonElement>('step-out');
const stepBreak = byId<HTMLButtonElement>('step-break');
const stepTab = byId<HTMLButtonElement>('tab-step');
const stepWhat = byId<HTMLElement>('step-what');
const stepVars = byId<HTMLUListElement>('step-vars');
const stepCalls = byId<HTMLOListElement>('step-calls');
const clearButton = byId<HTMLButtonElement>('clear');

byId<HTMLElement>('version').textContent = `우사기랭 ${version}`;

const DRAFT_KEY = 'usagi-lang:draft';
const runner = new Runner();
const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const runKey = mac ? '⌘↵' : 'Ctrl ↵';
const tidyKey = mac ? '⇧⌥F' : 'Shift+Alt+F';
const stepKey = mac ? '⇧⌘↵' : 'Ctrl+Shift+↵';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const words = new Words(LANGUAGE);

let files: File[] = [{ name: 'main.yaha', source: '' }];
let active = 0;
let mark: Mark | null = null;
let warnings = 0;
let problems: Problem[] = [];
let checkTimer = 0;
let stepping: Stepping | null = null;
let base: string[] = [];
let rows: string[] = [];
let decorated = 0;
let gutterKinds = new Map<number, string>();
const breakpoints = new Map<string, Set<number>>();

const fileOf = (pos: Pos) => pos.file ?? files[0].name;
const known = (pos: Pos) => files.some((file) => file.name === fileOf(pos));
const moduleName = (index: number) => `${words.atomName(index)}.yaha`;
const isPairs = (value: unknown): value is [string, string][] =>
  Array.isArray(value) && value.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === 'string'));

const checkMarks = (): Mark[] => problems.map((problem) => ({ ...problem.pos, kind: problem.kind === 'error' ? 'check-error' : 'check-warn' }));

function render(): void {
  const shown = mark && fileOf(mark) === files[active].name ? mark : null;
  const found = checkMarks();
  rows = source.value.split('\n');
  base = paintLines(source.value, shown ? [...found, shown] : found);
  painted.innerHTML = `<span>${base.join('</span>\n<span>')}</span>\n`;
  decorated = 0;
  gutterKinds = new Map();
  for (const item of found) if (gutterKinds.get(item.line) !== 'check-error') gutterKinds.set(item.line, item.kind);
  if (shown) gutterKinds.set(shown.line, shown.kind);
  renderGutter();
  paintStep();
  syncScroll();
}

function renderGutter(): void {
  const stops = breakpoints.get(files[active].name);
  gutter.innerHTML = rows
    .map((_, i) => {
      const kind = gutterKinds.get(i + 1);
      const stop = stops?.has(i + 1);
      return kind || stop ? `<span class="${kind ? `mark ${kind}` : ''}${stop ? ' bp' : ''}">${i + 1}</span>` : String(i + 1);
    })
    .join('\n');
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
  if (stepping) endStep();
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
  if (stepping) endStep();
  breakpoints.delete(file.name);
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
  if (!band.hidden) moveBand();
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
  if (stepping) endStep();
  breakpoints.clear();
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
  if (stepping) endStep();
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

function addFollow(box: HTMLSpanElement): void {
  const follow = document.createElement('button');
  follow.type = 'button';
  follow.className = 'jump';
  follow.textContent = '단계로 따라가기';
  follow.addEventListener('click', () => startStep(true));
  box.append(follow);
}

function fail(message: string, pos: Pos | undefined, trace: Step[] = [], follow = false): void {
  const box = append(message, 'error');
  const steps = trace.flatMap((step) => (step.kind === 'gap' ? [] : [step.pos]));
  const anchor = pos && known(pos) ? pos : steps.find(known);
  if (!anchor) {
    if (follow) addFollow(box);
    addTrace(box, trace);
    setStatus('하아? 오류가 났습니다', 'error');
    return;
  }
  addJump(box, anchor);
  if (follow) addFollow(box);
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
  if (stepping) endStep();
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
    setStatus(stepping ? '기록을 멈췄습니다' : '실행을 멈췄습니다', 'idle');
    return;
  }
  if (stepping) endStep();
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
      fail(message, pos, trace, true);
    },
  });
}

const stepFile = (s: Stepping, index: number) => (index === 0 ? files[0].name : s.t.names[index]);
const stepPos = (s: Stepping, k: number): Pos => {
  const index = s.t.files[k];
  return index > 0 ? { line: s.t.lines[k], col: s.t.cols[k], file: s.t.names[index] } : { line: s.t.lines[k], col: s.t.cols[k] };
};
const onActive = (s: Stepping, k: number) => s.t.lines[k] > 0 && stepFile(s, s.t.files[k]) === files[active].name;
const clip = (text: string, room: number) => (text.length > room ? `${text.slice(0, room)}…` : text);

function metrics(): { top: number; height: number } {
  return { top: parseFloat(getComputedStyle(gutter).paddingTop) || 0, height: parseFloat(getComputedStyle(source).lineHeight) || 24 };
}

function moveBand(): void {
  const line = Number(band.dataset.line);
  const { top, height } = metrics();
  band.style.height = `${height}px`;
  band.style.transform = `translateY(${top + (line - 1) * height - source.scrollTop}px)`;
}

function placeBand(): void {
  const s = stepping;
  if (!s || !onActive(s, s.at)) {
    band.hidden = true;
    return;
  }
  const line = s.t.lines[s.at];
  band.hidden = false;
  band.dataset.line = String(line);
  band.dataset.kind = s.t.kinds[s.at] === ERROR ? 'error' : 'step';
  const { top, height } = metrics();
  const y = top + (line - 1) * height;
  if (y < source.scrollTop + height || y > source.scrollTop + source.clientHeight - 2 * height) {
    source.scrollTop = Math.max(0, y - source.clientHeight / 3);
  }
  syncScroll();
  moveBand();
}

function inlineNote(s: Stepping, k: number): string {
  if (s.t.kinds[k] === ERROR) return clip(short(s.t.failure?.message ?? ''), 60);
  return s.view?.step === k ? clip(s.view.note, 60) : '';
}

function paintStep(): void {
  if (decorated) {
    const node = painted.children[decorated - 1];
    if (node) node.innerHTML = base[decorated - 1];
    decorated = 0;
  }
  const s = stepping;
  if (!s || !onActive(s, s.at)) return;
  const k = s.at;
  const line = s.t.lines[k];
  const node = painted.children[line - 1];
  if (!node) return;
  const marks: Mark[] = checkMarks().filter((item) => item.line === line).map((item) => ({ ...item, line: 1 }));
  marks.push({ line: 1, col: s.t.cols[k], kind: 'step' });
  if (s.t.kinds[k] === ERROR) marks.push({ line: 1, col: s.t.cols[k], kind: 'error' });
  const note = inlineNote(s, k);
  node.innerHTML = paintLine(rows[line - 1] ?? '', marks) + (note ? `<span class="t-inline" data-kind="${s.t.kinds[k] === ERROR ? 'error' : 'note'}">${escape(note)}</span>` : '');
  decorated = line;
}

const WINDOW = 200;
const elided = Object.assign(document.createElement('span'), { className: 'note elided' });

const target = (pos: Pos) => `data-line="${pos.line}" data-col="${pos.col}"${pos.file ? ` data-file="${escape(pos.file)}"` : ''}`;

function entries(log: Entry[], from: number, to: number): string {
  let html = '';
  for (let i = from; i < to; i++) {
    const entry = log[i];
    if (entry.kind === 'out') {
      html += `<span>${escape(entry.text)}</span>`;
      continue;
    }
    const previous = log[i - 1];
    const gap = previous && previous.kind === 'out' && !previous.text.endsWith('\n') ? '\n' : '';
    const pos = entry.pos!;
    html +=
      entry.kind === 'peek'
        ? `<span class="peek">${gap}<button type="button" class="place" ${target(pos)} aria-label="${escape(place(pos).slice(1, -1))} 자리로 가기">${escape(place(pos))}</button> ${escape(entry.text)}\n</span>`
        : `<span class="warn">${gap}${escape(entry.text)}<button type="button" class="jump" ${target(pos)}>그 자리로 가기</button></span>`;
  }
  return html;
}

function finalNode(s: Stepping): HTMLElement | null {
  const kind = s.t.kinds[s.t.count - 1];
  if (kind === CUT) {
    const span = document.createElement('span');
    span.className = 'note';
    span.textContent = `\n단계가 ${LIMIT.toLocaleString('ko-KR')}개를 넘어서 여기까지만 기록했습니다.`;
    return span;
  }
  if (kind !== ERROR || !s.t.failure) return null;
  const box = document.createElement('span');
  box.className = 'error';
  const last = s.t.log[s.t.log.length - 1];
  box.textContent = last && !(last.kind === 'out' && last.text.endsWith('\n')) ? `\n${s.t.failure.message}` : s.t.failure.message;
  addTrace(box, s.t.failure.trace);
  return box;
}

function showOutput(s: Stepping, k: number): void {
  const log = s.t.log;
  let lo = 0;
  let hi = log.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (log[mid].step <= k) lo = mid + 1;
    else hi = mid;
  }
  const first = Math.max(0, lo - WINDOW);
  const final = k === s.t.count - 1 ? (s.final ??= finalNode(s)) : null;
  if (lo === s.shown && first === s.first && (final ? final.isConnected : !s.final?.isConnected)) return;
  if (s.final?.isConnected) s.final.remove();
  if (first >= s.shown || lo <= s.first || Math.abs(first - s.first) + Math.abs(lo - s.shown) > WINDOW / 2) {
    output.innerHTML = entries(log, first, lo);
  } else {
    if (elided.isConnected) elided.remove();
    for (let i = s.shown; i > lo; i--) output.lastChild!.remove();
    for (let i = s.first; i < first; i++) output.firstChild!.remove();
    if (first < s.first) output.insertAdjacentHTML('afterbegin', entries(log, first, s.first));
    if (lo > s.shown) output.insertAdjacentHTML('beforeend', entries(log, s.shown, lo));
  }
  s.first = first;
  s.shown = lo;
  if (first > 0) {
    elided.textContent = `앞의 출력 ${first.toLocaleString('ko-KR')}개는 줄여서 보여 주지 않습니다\n`;
    output.prepend(elided);
  }
  if (final) output.append(final);
  output.scrollTop = output.scrollHeight;
}

function go(k: number): void {
  const s = stepping;
  if (!s) return;
  k = Math.max(0, Math.min(k, s.t.count - 1));
  s.at = k;
  stepRange.value = String(k);
  stepCount.textContent = `${k + 1} / ${s.t.count}`;
  stepBack.disabled = k === 0;
  stepNext.disabled = stepOver.disabled = stepOut.disabled = stepBreak.disabled = k === s.t.count - 1;
  showOutput(s, k);
  const index = s.t.lines[k] ? files.findIndex((file) => file.name === stepFile(s, s.t.files[k])) : -1;
  if (index >= 0 && index !== active) open(index);
  else paintStep();
  placeBand();
  runner.view(k);
}

function over(direction: 1 | -1): number {
  const s = stepping!;
  const depth = s.t.depths[s.at];
  for (let j = s.at + direction; j >= 0 && j < s.t.count; j += direction) if (s.t.depths[j] <= depth) return j;
  return direction > 0 ? s.t.count - 1 : 0;
}

function out(): number {
  const s = stepping!;
  const depth = s.t.depths[s.at];
  for (let j = s.at + 1; j < s.t.count; j++) if (s.t.depths[j] < depth) return j;
  return s.t.count - 1;
}

function toBreak(): number {
  const s = stepping!;
  const t = s.t;
  const keys = new Set<number>();
  for (const [name, lines] of breakpoints) {
    const index = name === files[0].name ? 0 : t.names.indexOf(name);
    if (index >= 0) for (const line of lines) keys.add(index * 0x100000 + line);
  }
  if (keys.size) {
    for (let j = s.at + 1; j < t.count; j++) {
      if (t.kinds[j] === RETURN || !t.lines[j]) continue;
      const key = t.files[j] * 0x100000 + t.lines[j];
      if (keys.has(key) && (t.files[j - 1] * 0x100000 + t.lines[j - 1] !== key || t.depths[j - 1] !== t.depths[j])) return j;
    }
  }
  return t.count - 1;
}

const KIND_LABEL: Record<number, string> = { [RETURN]: '반환', [ERROR]: '오류', [END]: '끝', [CUT]: '상한' };

function showView(view: View): void {
  const s = stepping;
  if (!s || view.step !== s.at) return;
  s.view = view;
  paintStep();
  const t = s.t;
  const k = view.step;
  const kind = t.kinds[k];
  const head = document.createElement('p');
  head.className = 'step-kind';
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.dataset.kind = kind === ERROR ? 'error' : kind === END ? 'end' : 'step';
  badge.textContent = kind === ARM ? `${view.arm}번째 분기` : (KIND_LABEL[kind] ?? '문');
  head.append(badge);
  if (t.lines[k]) head.append(' ', placeLink(stepPos(s, k)));
  if (view.word) {
    const word = document.createElement('code');
    word.innerHTML = highlight(view.word).trimEnd();
    head.append(' ', word);
  }
  const note = document.createElement('p');
  note.className = 'step-note';
  note.dataset.kind = kind === ERROR ? 'error' : 'note';
  note.textContent =
    kind === END ? '프로그램이 끝났습니다'
    : kind === CUT ? `단계가 ${LIMIT.toLocaleString('ko-KR')}개를 넘어서 여기까지만 기록했습니다`
    : kind === ERROR ? (t.failure?.message ?? '')
    : kind === RETURN && view.from ? `${view.from} ${view.note}`
    : view.note;
  stepWhat.replaceChildren(head, ...(note.textContent ? [note] : []));
  stepVars.innerHTML = view.variables.length
    ? view.variables
        .map((item) => `<li${item.changed ? ' data-changed' : ''}><code class="t-var">${escape(item.name)}</code><code class="value">${escape(item.value)}${item.text ? `<span class="text">${escape(item.text)}</span>` : ''}</code></li>`)
        .join('')
    : '<li class="step-empty">아직 바인딩한 변수가 없습니다</li>';
  const calls = view.calls.map((call) => {
    const item = document.createElement('li');
    const name = document.createElement('code');
    name.className = call.module ? '' : 't-fn';
    name.textContent = call.name;
    item.append(name);
    if (call.args) item.append(' ', Object.assign(document.createElement('code'), { className: 'args', textContent: call.args }));
    if (call.module) item.append(' 불러오는 중');
    if (call.place) item.append(' ', placeLink(call.place));
    else if (call.file) item.append(' ', Object.assign(document.createElement('span'), { className: 'muted', textContent: `${call.file} 안에서` }));
    return item;
  });
  if (view.hidden) calls.push(Object.assign(document.createElement('li'), { className: 'step-empty', textContent: `… ${view.hidden}개 더` }));
  if (!calls.length) calls.push(Object.assign(document.createElement('li'), { className: 'step-empty', textContent: '맨 바깥에 있습니다' }));
  stepCalls.replaceChildren(...calls);
}

function startStep(fromError = false): void {
  if (stepping) endStep();
  if (runner.running) {
    runner.stop();
    setRunning(false);
  }
  output.replaceChildren();
  setMark(null);
  setStatus('한 단계씩 기록하는 중…', 'busy');
  stepButton.disabled = true;
  const [main, ...modules] = files;
  runner.record(
    { source: main.source, input: stdin.value, modules: modules.map((file) => [file.name, file.source]) },
    {
      timeline: (timeline) => enterStep(timeline, fromError),
      view: showView,
      error: (message) => {
        stepButton.disabled = false;
        fail(message, undefined);
      },
    },
  );
}

function enterStep(timeline: Timeline, fromError: boolean): void {
  stepButton.disabled = false;
  const previous = document.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
  stepping = { t: timeline, at: -1, first: 0, shown: 0, final: null, view: null, tab: previous === stepTab ? null : previous };
  editorPane.classList.add('stepping');
  output.classList.add('stepping');
  source.readOnly = true;
  stepbar.hidden = false;
  clearButton.disabled = true;
  stepButton.setAttribute('aria-pressed', 'true');
  stepButton.textContent = '단계 끝내기';
  stepRange.max = String(timeline.count - 1);
  stepTab.hidden = false;
  selectTab(stepTab);
  const kind = timeline.kinds[timeline.count - 1];
  const ending = kind === ERROR ? '오류가 난 곳까지' : kind === CUT ? `${LIMIT.toLocaleString('ko-KR')}단계까지` : '끝까지';
  setStatus(`${ending} ${timeline.count.toLocaleString('ko-KR')}단계를 기록했습니다. ←/→로 한 단계씩, ⇧←/⇧→로 건너뛰며 봅니다`, 'ok');
  go(fromError ? timeline.count - 1 : 0);
  stepNext.focus({ preventScroll: true });
}

function endStep(): void {
  const s = stepping;
  if (!s) return;
  runner.stop();
  stepping = null;
  editorPane.classList.remove('stepping');
  output.classList.remove('stepping');
  source.readOnly = false;
  stepbar.hidden = true;
  band.hidden = true;
  clearButton.disabled = false;
  stepButton.setAttribute('aria-pressed', 'false');
  stepButton.textContent = '단계 실행';
  if (stepTab.getAttribute('aria-selected') === 'true') selectTab(s.tab ?? byId<HTMLButtonElement>('tab-input'));
  stepTab.hidden = true;
  paintStep();
  setStatus('단계 실행을 끝냈습니다', 'idle');
}

function toggleBreak(line: number): void {
  const name = files[active].name;
  let lines = breakpoints.get(name);
  if (!lines) breakpoints.set(name, (lines = new Set()));
  const had = lines.delete(line);
  if (!had) lines.add(line);
  if (!lines.size) breakpoints.delete(name);
  renderGutter();
  setStatus(had ? `${line}줄의 중단점을 뺐습니다` : `${line}줄에 중단점을 놓았습니다. 단계 실행에서 ⏭로 여기까지 갑니다`, 'idle');
}

function stepKeys(event: KeyboardEvent): void {
  if (!stepping || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement;
  if (target !== source && target.matches('input, textarea, select')) return;
  const s = stepping;
  if (event.key === 'ArrowRight') go(event.shiftKey ? over(1) : s.at + 1);
  else if (event.key === 'ArrowLeft') go(event.shiftKey ? over(-1) : s.at - 1);
  else if (event.key === 'ArrowUp' && !event.shiftKey) go(out());
  else if (event.key === 'Escape') {
    endStep();
    source.focus({ preventScroll: true });
  } else return;
  event.preventDefault();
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

const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

function selectTab(tab: HTMLButtonElement): void {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    byId(t.getAttribute('aria-controls')!).hidden = !selected;
  }
}

function setupTabs(): void {
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.stopPropagation();
      const shown = tabs.filter((t) => !t.hidden);
      const next = shown[(shown.indexOf(tab) + step + shown.length) % shown.length];
      selectTab(next);
      next.focus();
    });
  }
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
  stepButton.title = `한 단계씩 따라가기 (${stepKey})`;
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
    if (event.key === 'F9') {
      event.preventDefault();
      toggleBreak(source.value.slice(0, source.selectionStart).split('\n').length);
    }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!event.shiftKey) run();
      else if (stepping) endStep();
      else startStep();
      return;
    }
    stepKeys(event);
  });
  gutter.addEventListener('click', (event) => {
    const { top, height } = metrics();
    const line = Math.floor((event.clientY - gutter.getBoundingClientRect().top + gutter.scrollTop - top) / height) + 1;
    if (line >= 1 && line <= rows.length) toggleBreak(line);
  });
  stepButton.addEventListener('click', () => (stepping ? endStep() : startStep()));
  stepRange.addEventListener('input', () => go(Number(stepRange.value)));
  stepBack.addEventListener('click', () => stepping && go(stepping.at - 1));
  stepNext.addEventListener('click', () => stepping && go(stepping.at + 1));
  stepOver.addEventListener('click', () => stepping && go(over(1)));
  stepOut.addEventListener('click', () => stepping && go(out()));
  stepBreak.addEventListener('click', () => stepping && go(toBreak()));
  byId<HTMLButtonElement>('step-exit').addEventListener('click', () => {
    endStep();
    source.focus({ preventScroll: true });
  });
  stdin.addEventListener('input', saveDraft);
  runButton.addEventListener('click', run);
  tidyButton.addEventListener('click', tidy);
  problemButton.addEventListener('click', nextProblem);
  addButton.addEventListener('click', addFile);
  shareButton.addEventListener('click', share);
  output.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('button[data-line]');
    if (!button) return;
    const { line, col, file } = button.dataset;
    goTo(file ? { line: Number(line), col: Number(col), file } : { line: Number(line), col: Number(col) });
  });
  clearButton.addEventListener('click', () => {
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
