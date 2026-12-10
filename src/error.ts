export type Pos = { line: number; col: number; file?: string };
export type Warning = { message: string; pos: Pos };

const where = (pos?: Pos) => (pos ? ` (${pos.file ? `${pos.file} ` : ''}${pos.line}줄 ${pos.col}칸)` : '');
const copy = ({ line, col, file }: Pos): Pos => (file ? { line, col, file } : { line, col });

export class UsagiError extends Error {
  pos: Pos | undefined;

  constructor(message: string, pos?: Pos) {
    super(`하아? 하아?${where(pos)} ${message}`);
    this.name = 'UsagiError';
    this.pos = pos ? copy(pos) : undefined;
  }
}

export function warning(message: string, pos: Pos): Warning {
  return { message: `하아?${where(pos)} ${message}`, pos: copy(pos) };
}
