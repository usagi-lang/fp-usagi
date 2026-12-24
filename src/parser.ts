import { tokenize } from './lexer.ts';
import type { Token } from './lexer.ts';
import type { Words } from './words.ts';
import { UsagiError } from './error.ts';
import type { Pos } from './error.ts';

export type Block = { kind: 'block'; body: Node[]; funcs: FuncDecl[]; line: number; col: number; file?: string };
export type FuncDecl = { kind: 'func'; index: number; name: string; params: number[]; body: Node[]; funcs: FuncDecl[]; line: number; col: number; file?: string };
export type Lambda = { kind: 'lambda'; params: number[]; body: Node[]; funcs: FuncDecl[]; line: number; col: number; file?: string };
export type Node = Token | Block | FuncDecl | Lambda;

type Closer = { matches: (token: Token) => boolean; word: string; opener: Pos };

const at = ({ line, col, file }: Token): Pos => (file ? { line, col, file } : { line, col });
const code = (body: Node[]) => ({ body, funcs: body.filter((node) => node.kind === 'func') });

export function parse(source: string, words: Words, file?: string): Node[] {
  const tokens = tokenize(source, words, file);
  const { BlockEnd } = words.lang;
  let i = 0;

  const isBlockEnd = (token: Token) => token.word.kind === 'keyword' && token.word.keyword === 'blockEnd';
  const isBlockStart = (token: Token | undefined) =>
    token?.word.kind === 'keyword' && token.word.keyword === 'blockStart';

  function params(): number[] {
    const slots: number[] = [];
    for (let token = tokens[i]; token?.word.kind === 'variable'; token = tokens[++i]) {
      if (slots.includes(token.word.slot)) throw new UsagiError(`매개변수 '${token.text}'와 글자 수가 같은 매개변수가 이미 있네!`, token);
      slots.push(token.word.slot);
    }
    return slots;
  }

  function sequence(closer: Closer | null): Node[] {
    const nodes: Node[] = [];
    while (i < tokens.length) {
      const token = tokens[i++];
      if (closer?.matches(token)) return nodes;
      const word = token.word;
      if (isBlockStart(token)) {
        nodes.push({ kind: 'block', ...code(sequence({ matches: isBlockEnd, word: BlockEnd, opener: token })), ...at(token) });
      } else if (isBlockEnd(token) || word.kind === 'funcEnd') {
        throw new UsagiError(closer ? `'${closer.word}'(으)로 닫아야 하는데 '${token.text}'가 나왔네!` : `연 적 없는 '${token.text}'가 나왔네!`, token);
      } else if (word.kind === 'keyword' && word.keyword === 'functionStart') {
        nodes.push(fn(token));
      } else {
        nodes.push(token);
      }
    }
    if (closer) throw new UsagiError(`'${closer.word}'(으)로 닫아야 하는데 코드가 끝나 버렸어!`, closer.opener);
    return nodes;
  }

  function fn(start: Token): Node {
    const name = tokens[i];
    const pos = at(start);
    if (name?.word.kind === 'funcDecl') {
      i++;
      const index = name.word.index;
      const end = words.functionName(index, words.lang.FunctionEndSuffix);
      const ps = params();
      const body = sequence({ matches: (t) => t.word.kind === 'funcEnd' && t.word.index === index, word: end, opener: start });
      return { kind: 'func', index, name: words.functionName(index), params: ps, ...code(body), ...pos };
    }
    const ps = params();
    const open = tokens[i];
    if (!isBlockStart(open)) {
      throw new UsagiError(`익명 함수는 매개변수 다음에 '${words.lang.BlockStart}'로 본문을 열면 돼`, open ?? start);
    }
    i++;
    const body = sequence({ matches: isBlockEnd, word: BlockEnd, opener: open });
    return { kind: 'lambda', params: ps, ...code(body), ...pos };
  }

  return sequence(null);
}

export function splitArms(block: Block): Node[][] | null {
  const [first] = block.body;
  if (!first || first.line === block.line) return null;
  const base = first.kind === 'token' ? first.indent : first.col;
  const arms: Node[][] = [];
  for (const node of block.body) {
    if (!arms.length || (node.kind === 'token' && node.col === node.indent && node.indent <= base)) arms.push([]);
    arms[arms.length - 1].push(node);
  }
  return arms;
}
