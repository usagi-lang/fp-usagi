import type { Value } from './interpreter.ts';

export type Tree = { key: Value; value: Value; left: Tree; right: Tree; height: number; size: number } | null;
export type Dict = { kind: 'dict'; root: Tree };

const height = (tree: Tree) => (tree ? tree.height : 0);
const size = (tree: Tree) => (tree ? tree.size : 0);

function rank(value: Value): number {
  if (typeof value === 'bigint') return 0;
  if (value.kind === 'atom') return 1;
  if (value.kind === 'cons' || value.kind === 'empty') return 2;
  return 3;
}

export function keyable(value: Value): boolean {
  for (;;) {
    if (typeof value === 'bigint') return true;
    if (value.kind === 'atom' || value.kind === 'empty') return true;
    if (value.kind === 'dict') return pairs(value.root).every(([, item]) => keyable(item));
    if (value.kind !== 'cons') return false;
    if (!keyable(value.head)) return false;
    value = value.tail;
  }
}

export function order(a: Value, b: Value): number {
  for (;;) {
    const gap = rank(a) - rank(b);
    if (gap) return gap;
    if (typeof a === 'bigint' || typeof b === 'bigint') return a < b ? -1 : a > b ? 1 : 0;
    if (a.kind === 'atom' && b.kind === 'atom') return a.index - b.index;
    if (a.kind === 'dict' && b.kind === 'dict') return orderPairs(pairs(a.root), pairs(b.root));
    if (a.kind === 'empty' || b.kind === 'empty') return (a.kind === 'empty' ? 0 : 1) - (b.kind === 'empty' ? 0 : 1);
    if (a.kind !== 'cons' || b.kind !== 'cons') return 0;
    const head = order(a.head, b.head);
    if (head) return head;
    a = a.tail;
    b = b.tail;
  }
}

function orderPairs(a: [Value, Value][], b: [Value, Value][]): number {
  for (let k = 0; k < a.length && k < b.length; k++) {
    const gap = order(a[k][0], b[k][0]) || order(a[k][1], b[k][1]);
    if (gap) return gap;
  }
  return a.length - b.length;
}

function node(key: Value, value: Value, left: Tree, right: Tree): Tree {
  return { key, value, left, right, height: Math.max(height(left), height(right)) + 1, size: size(left) + size(right) + 1 };
}

function balance(key: Value, value: Value, left: Tree, right: Tree): Tree {
  if (height(left) > height(right) + 1) {
    const l = left!;
    if (height(l.left) >= height(l.right)) return node(l.key, l.value, l.left, node(key, value, l.right, right));
    const lr = l.right!;
    return node(lr.key, lr.value, node(l.key, l.value, l.left, lr.left), node(key, value, lr.right, right));
  }
  if (height(right) > height(left) + 1) {
    const r = right!;
    if (height(r.right) >= height(r.left)) return node(r.key, r.value, node(key, value, left, r.left), r.right);
    const rl = r.left!;
    return node(rl.key, rl.value, node(key, value, left, rl.left), node(r.key, r.value, rl.right, r.right));
  }
  return node(key, value, left, right);
}

export function put(tree: Tree, key: Value, value: Value): Tree {
  if (!tree) return node(key, value, null, null);
  const gap = order(key, tree.key);
  if (gap < 0) return balance(tree.key, tree.value, put(tree.left, key, value), tree.right);
  if (gap > 0) return balance(tree.key, tree.value, tree.left, put(tree.right, key, value));
  return node(key, value, tree.left, tree.right);
}

export function get(tree: Tree, key: Value): Value | undefined {
  while (tree) {
    const gap = order(key, tree.key);
    if (!gap) return tree.value;
    tree = gap < 0 ? tree.left : tree.right;
  }
  return undefined;
}

export function remove(tree: Tree, key: Value): Tree {
  if (!tree) return null;
  const gap = order(key, tree.key);
  if (gap < 0) {
    const left = remove(tree.left, key);
    return left === tree.left ? tree : balance(tree.key, tree.value, left, tree.right);
  }
  if (gap > 0) {
    const right = remove(tree.right, key);
    return right === tree.right ? tree : balance(tree.key, tree.value, tree.left, right);
  }
  if (!tree.left) return tree.right;
  if (!tree.right) return tree.left;
  let first = tree.right;
  while (first.left) first = first.left;
  return balance(first.key, first.value, tree.left, removeFirst(tree.right));
}

function removeFirst(tree: NonNullable<Tree>): Tree {
  return tree.left ? balance(tree.key, tree.value, removeFirst(tree.left), tree.right) : tree.right;
}

export function pairs(tree: Tree, limit = Infinity): [Value, Value][] {
  const found: [Value, Value][] = [];
  const stack: NonNullable<Tree>[] = [];
  for (let at = tree; (at || stack.length) && found.length < limit; ) {
    while (at) {
      stack.push(at);
      at = at.left;
    }
    const top = stack.pop()!;
    found.push([top.key, top.value]);
    at = top.right;
  }
  return found;
}

export function count(tree: Tree): number {
  return size(tree);
}
