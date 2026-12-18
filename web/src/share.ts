export type Shared = { files: [string, string][]; input: string };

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

const isPairs = (value: unknown): value is [string, string][] =>
  Array.isArray(value) && value.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === 'string'));

export function shareHash({ files, input }: Shared): string {
  const code = files.length === 1 ? `c=${toBase64Url(files[0][1])}` : `f=${toBase64Url(JSON.stringify(files))}`;
  return input ? `${code}&i=${toBase64Url(input)}` : code;
}

export function readShare(hash: string): Shared | null {
  const params = new Map(
    hash
      .replace(/^#/, '')
      .split('&')
      .map((part) => [part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)] as const),
  );
  const input = params.has('i') ? fromBase64Url(params.get('i')!) : '';
  if (input === null) return null;
  const code = params.get('c');
  if (code !== undefined) {
    const text = fromBase64Url(code);
    return text === null ? null : { files: [['공유된 코드.yaha', text]], input };
  }
  const list = params.get('f');
  if (list === undefined) return null;
  try {
    const pairs: unknown = JSON.parse(fromBase64Url(list) ?? 'null');
    return isPairs(pairs) && pairs.length > 0 ? { files: pairs, input } : null;
  } catch {
    return null;
  }
}
