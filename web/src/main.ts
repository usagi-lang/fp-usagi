import { encodeNumber, encodeText } from '../../src/encode.ts';
import { LANGUAGE } from '../../src/language.ts';
import { DICTIONARY } from './docs.ts';
import { EXAMPLES } from './examples.ts';
import type { Example } from './examples.ts';
import { highlight, inline } from './highlight.ts';
import { dropdown } from './menu.ts';
import { addFile, byId, files, insert, load, setStatus, setup, source, stdin, tidy, tidyKey, words } from './studio.ts';
import type { File } from './studio.ts';

type Draft = { source: string; name: string; input: string; modules?: [string, string][] };

const picker = byId<HTMLSelectElement>('example');
const tidyButton = byId<HTMLButtonElement>('tidy');
const numberInput = byId<HTMLInputElement>('num-input');
const numberOutput = byId('num-output');
const numberInsert = byId<HTMLButtonElement>('num-insert');
const textInput = byId<HTMLTextAreaElement>('text-input');
const welcome = byId('welcome');
const stepTab = byId<HTMLButtonElement>('tab-step');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

const DRAFT_KEY = 'usagi-lang:draft';
const moduleName = (index: number) => `${words.atomName(index)}.yaha`;
const isPairs = (value: unknown): value is [string, string][] =>
  Array.isArray(value) && value.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === 'string'));

let before = tabs[0];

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

const withModules = (name: string, source: string, modules: [string, string][] = []): File[] => [
  { name, source },
  ...modules.map(([module, code]) => ({ name: module, source: code })),
];

function loadExample(example: Example): void {
  load(withModules(example.name, example.source, example.modules), example.input);
  setStatus(`${example.title} 예제를 열었습니다`, 'idle');
}

function addModule(): void {
  let index = 1;
  while (files.some((file) => file.name === moduleName(index))) index++;
  addFile({ name: moduleName(index), source: '' });
  setStatus(`${moduleName(index)}를 만들었습니다. 맨 위에서 '${LANGUAGE.Return}'로 반환한 값을 '${LANGUAGE.Import} ${words.atomName(index)}'으로 불러옵니다`, 'idle');
  source.focus();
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

function selectTab(tab: HTMLButtonElement): void {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    byId(t.getAttribute('aria-controls')!).hidden = !selected;
  }
}

const selected = () => tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')!;

function stepped(on: boolean): void {
  if (on) {
    if (selected() !== stepTab) before = selected();
    stepTab.hidden = false;
    selectTab(stepTab);
    return;
  }
  if (selected() === stepTab) selectTab(before);
  stepTab.hidden = true;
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

function setupMore(): void {
  const close = dropdown(byId<HTMLButtonElement>('more'), byId('more-panel'));
  const valid = () => /^-?\d+$/.test(numberInput.value.trim());
  tidyButton.querySelector('kbd')!.textContent = tidyKey;
  tidyButton.addEventListener('click', () => {
    close();
    tidy();
  });
  numberInput.addEventListener('input', () => {
    const ok = valid();
    numberOutput.innerHTML = ok ? highlight(encodeNumber(BigInt(numberInput.value.trim()))).trimEnd() : '';
    numberOutput.dataset.empty = String(!ok);
    numberInsert.disabled = !ok;
  });
  numberInsert.addEventListener('click', () => {
    if (!valid()) return;
    close();
    insert(encodeNumber(BigInt(numberInput.value.trim())));
  });
  byId('text-make').addEventListener('click', () => {
    if (!textInput.value) {
      textInput.focus();
      return;
    }
    close();
    load([{ name: '문자열.yaha', source: encodeText(textInput.value) }]);
    setStatus('문자열을 출력하는 프로그램을 만들었습니다', 'ok');
    source.focus();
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
  if (/^#(docs|lesson-\d+)$/.test(location.hash)) {
    location.replace('tutorial/');
    return;
  }
  setup({ missing: "편집기 위의 '+'로 파일을 더하면 돼", removable: true, changed: saveDraft, stepped });
  setupExamples();
  setupTabs();
  setupDictionary();
  setupMore();
  byId('file-add').addEventListener('click', addModule);
  byId('share').addEventListener('click', share);
  byId('welcome-close').addEventListener('click', () => {
    welcome.hidden = true;
    source.focus();
  });

  const shared = readShared();
  const draft = readDraft();
  if (shared) {
    load(shared);
    setStatus('공유된 코드를 열었습니다', 'idle');
  } else if (draft) {
    load(withModules(draft.name || 'main.yaha', draft.source, draft.modules), draft.input);
  } else {
    welcome.hidden = false;
    loadExample(EXAMPLES[0]);
    setStatus('준비됨', 'idle');
  }
}

start();
