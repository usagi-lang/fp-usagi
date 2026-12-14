const files = import.meta.glob(['../../examples/*.yaha', '../../examples/*/*.yaha'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export type Example = { id: string; title: string; input: string; name: string; source: string; modules: [string, string][] };

const LIST: Pick<Example, 'id' | 'title' | 'input'>[] = [
  { id: 'twice', title: '두 번 적용하기', input: '' },
  { id: 'pipeline', title: '부분 적용 · 합성 · 파이프', input: '' },
  { id: 'hello', title: 'Hello, world!', input: '' },
  { id: 'factorial', title: '팩토리얼', input: '' },
  { id: 'fibonacci', title: '피보나치', input: '' },
  { id: 'gcd', title: '최대공약수 (조건식)', input: '' },
  { id: 'list', title: '리스트와 map · filter · fold', input: '' },
  { id: 'primes', title: '소수 거르기', input: '' },
  { id: 'sort', title: '삽입 정렬 (구조 분해)', input: '' },
  { id: 'calc', title: '식 계산기 (아톰 생성자 · match)', input: '' },
  { id: 'words', title: '단어 정렬 (리스트 함수)', input: '' },
  { id: 'closure-list', title: '함수로 만든 리스트', input: '' },
  { id: 'fizzbuzz', title: '피즈버즈', input: '' },
  { id: 'groups', title: '빈 줄로 나뉜 묶음 합 (입출력)', input: '3\n4\n\n10\n\n1\n2\n5\n' },
  { id: 'stats', title: '통계 모듈 (모듈)', input: '' },
  { id: 'tally', title: '단어 세기 (딕셔너리 · 표준 모듈)', input: '야하 우라 야하\n푸루루 야하 우라\n' },
  { id: 'reverse', title: '거꾸로 (입력 사용)', input: '우사기랭!\n' },
  { id: 'echo', title: '메아리 (입력 사용)', input: '야하! 우라~\n' },
];

const folder = (id: string): [string, string][] =>
  Object.entries(files)
    .filter(([path]) => path.startsWith(`../../examples/${id}/`))
    .map(([path, source]): [string, string] => [path.slice(`../../examples/${id}/`.length), source])
    .sort(([a], [b]) => a.length - b.length || a.localeCompare(b));

export const EXAMPLES: Example[] = LIST.map((example) => {
  const single = files[`../../examples/${example.id}.yaha`];
  if (single !== undefined) return { ...example, name: `${example.id}.yaha`, source: single, modules: [] };
  const all = folder(example.id);
  const main = all.find(([name]) => name === 'main.yaha');
  return { ...example, name: 'main.yaha', source: main?.[1] ?? '', modules: all.filter(([name]) => name !== 'main.yaha') };
});
