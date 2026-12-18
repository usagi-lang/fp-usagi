import { LANGUAGE } from '../../src/language.ts';
import { Words } from '../../src/words.ts';
import type { Keyword } from '../../src/words.ts';
import { DICTIONARY } from './dictionary.ts';

const words = new Words(LANGUAGE);

const MEANINGS = new Map<Keyword, string>();
for (const entry of DICTIONARY) {
  const first = words.classify(entry.word.split(' ')[0]);
  if (first.kind === 'keyword' && !MEANINGS.has(first.keyword)) MEANINGS.set(first.keyword, entry.meaning);
}
MEANINGS.set('functionStart', '함수 선언이나 익명 함수의 시작');
MEANINGS.set('blockEnd', '블록 끝');

export function keywordMeaning(keyword: Keyword): string | undefined {
  return MEANINGS.get(keyword);
}

export function meaning(text: string): string {
  const word = words.classify(text);
  switch (word.kind) {
    case 'keyword':
      return MEANINGS.get(word.keyword) ?? '';
    case 'number':
      return `정수 ${word.value}`;
    case 'variable':
      return `변수 (글자 ${word.slot}개)`;
    case 'varCall':
      return `변수 (글자 ${word.slot}개)에 담긴 함수 호출`;
    case 'atom':
      return `아톰 (글자 ${word.index}개 + \`${LANGUAGE.AtomSuffix}\`)`;
    case 'tag':
      return `아톰 생성자 (\`[${words.atomName(word.index)}, 값]\`을 만듦)`;
    case 'funcDecl':
      return `함수 선언 (\`${LANGUAGE.FunctionUnit}\` ${word.index}개)`;
    case 'funcEnd':
      return `함수 끝 (\`${LANGUAGE.FunctionUnit}\` ${word.index}개)`;
    case 'funcCall':
      return `함수 호출 (\`${LANGUAGE.FunctionUnit}\` ${word.index}개)`;
    case 'funcRef':
      return `함수 값 (\`${LANGUAGE.FunctionUnit}\` ${word.index}개)`;
    case 'unknown':
      return '키워드도 변수도 아닌 단어';
  }
}
