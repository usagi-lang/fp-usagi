import { version } from '../../package.json';
import { DICTIONARY } from './dictionary.ts';
import { escape, highlight, paintWords, prose } from './highlight.ts';
import { CHAPTERS, LESSONS } from './lessons.ts';
import { shareHash } from './share.ts';
import { TOUR } from './tour.ts';
import type { TourItem } from './tour.ts';
import './style.css';
import './docs.css';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const order = (item: TourItem) => LESSONS.findIndex((lesson) => lesson.id === item.lesson);
const chapters = CHAPTERS.map((chapter, index) => ({
  id: `chapter-${index + 1}`,
  title: chapter.title,
  items: TOUR.filter((item) => chapter.lessons.some((lesson) => lesson.id === item.lesson)).sort((a, b) => order(a) - order(b)),
}));

function sample(code: string, name = ''): string {
  const caption = name ? `<p class="sample-name">${escape(name)}</p>` : '';
  return `${caption}<pre class="sample"><code>${highlight(code.trimEnd()).trimEnd()}</code></pre>`;
}

function playground(item: TourItem): string {
  const main: [string, string] = [`${item.title}.yaha`, item.code];
  const files = [main, ...(item.modules ?? []).map((module): [string, string] => [module.name, module.code])];
  return `../#${shareHash({ files, input: item.input ?? '' })}`;
}

function entry(item: TourItem): string {
  const lesson = LESSONS.find((each) => each.id === item.lesson)!;
  const input = item.input ? `입력 <code>${escape(item.input.replace(/\n/g, '↵'))}</code> · ` : '';
  return `
    <article class="tour-item" id="${item.id}">
      <h3>${escape(item.title)}</h3>
      <p>${prose(item.text)}</p>
      ${(item.modules ?? []).map((module) => sample(module.code, module.name)).join('')}
      ${sample(item.code, item.modules ? `${item.title}.yaha` : '')}
      <div class="tour-foot">
        <span class="result">${input}결과 <code>${escape(item.result)}</code></span>
        <span class="tour-links">
          <a class="ghost small" href="${playground(item)}">플레이그라운드에서 열기</a>
          <a class="ghost small" href="../tutorial/#${lesson.id}" title="${escape(lesson.title)} 레슨">레슨으로</a>
        </span>
      </div>
    </article>`;
}

function render(): void {
  byId('chapters').innerHTML = chapters
    .map((chapter) => `<section class="chapter" id="${chapter.id}"><h2>${escape(chapter.title)}</h2>${chapter.items.map(entry).join('')}</section>`)
    .join('');
  byId('toc').innerHTML =
    chapters
      .map(
        (chapter) =>
          `<li data-chapter="${chapter.id}"><a href="#${chapter.id}">${escape(chapter.title)}</a><ol>${chapter.items
            .map((item) => `<li data-item="${item.id}"><a href="#${item.id}">${escape(item.title)}</a></li>`)
            .join('')}</ol></li>`,
      )
      .join('') + '<li data-chapter="keywords"><a href="#keywords">전체 키워드</a></li>';
  byId('keyword-rows').innerHTML = DICTIONARY.map(
    (row) => `<tr><td><code>${paintWords(row.word)}</code></td><td>${prose(row.meaning)}</td></tr>`,
  ).join('');
  byId('version').textContent = `우사기랭 ${version}`;
}

function filter(query: string): void {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (element: HTMLElement) => {
    const text = element.textContent!.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  let found = 0;
  for (const chapter of chapters) {
    let shown = 0;
    for (const item of chapter.items) {
      const visible = matches(byId(item.id));
      byId(item.id).hidden = !visible;
      document.querySelector<HTMLElement>(`[data-item="${item.id}"]`)!.hidden = !visible;
      if (visible) shown++;
    }
    byId(chapter.id).hidden = !shown;
    document.querySelector<HTMLElement>(`[data-chapter="${chapter.id}"]`)!.hidden = !shown;
    found += shown;
  }
  let rows = 0;
  for (const row of byId('keyword-rows').querySelectorAll('tr')) {
    row.hidden = !matches(row);
    if (!row.hidden) rows++;
  }
  byId('keywords').hidden = !rows;
  document.querySelector<HTMLElement>('[data-chapter="keywords"]')!.hidden = !rows;
  byId('empty').hidden = found + rows > 0;
}

function jump(): void {
  const old = /^#lesson-(\d+)$/.exec(location.hash);
  const item = old ? TOUR[Number(old[1]) - 1] : undefined;
  if (item) history.replaceState(null, '', `#${item.id}`);
  const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  target?.scrollIntoView();
}

render();
jump();
const search = byId<HTMLInputElement>('search');
search.addEventListener('input', () => filter(search.value));
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && document.activeElement !== search) {
    event.preventDefault();
    search.focus();
  }
});
