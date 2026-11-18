/* ============================================================
 * tests/shard.test.js — 分片传输的切分口径（卡 tmwlhcc4w）
 * ------------------------------------------------------------
 * 覆盖：
 *   - 前 depth 层进 shown，其余按父 id 进 rest（节点数守恒）
 *   - 边界父节点在 shown 里被**置为折叠**（与渲染层 lazyPrune 同一口径）
 *   - rest 里的子树**完整**（深层节点一个不少）
 *   - 不改入参（原树不被就地改写）
 *   - 深树 / 空树 / 单节点 的边界
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { splitTree } = require('../src/shard.js');

const count = (n) => 1 + (Array.isArray(n && n.children) ? n.children.reduce((a, c) => a + count(c), 0) : 0);

/* 造一棵 depth 层、每层 k 个孩子的树（节点带 data，模拟真实项目） */
function makeTree(depth, k) {
  let id = 0;
  const build = (level) => {
    id += 1;
    const node = { id: 'n' + id, topic: 't' + id, data: { detail: 'd' + id } };
    if (level < depth) node.children = Array.from({ length: k }, () => build(level + 1));
    return node;
  };
  return { meta: {}, format: 'node_tree', data: build(0) };
}

describe('splitTree', () => {
  it('节点数守恒：shown + rest 的子树 == 原树', () => {
    const tree = makeTree(3, 2);           // 1 + 2 + 4 + 8 = 15
    const r = splitTree(tree, 2);
    const restCount = r.rest.reduce((a, x) => a + x.kids.reduce((b, k) => b + count(k), 0), 0);
    expect(count(tree.data)).toBe(15);
    expect(r.shownNodes + r.restNodes).toBe(15);
    expect(restCount).toBe(r.restNodes);
    expect(r.totalNodes).toBe(15);
  });

  it('边界父节点在 shown 里被置为折叠（数据与画面一致）', () => {
    const tree = makeTree(3, 2);
    const r = splitTree(tree, 2);
    const collect = (n, out) => { out.push(n); (n.children || []).forEach((c) => collect(c, out)); return out; };
    const shownNodes = collect(r.shown.data, []);
    for (const pid of r.rest.map((x) => x.pid)) {
      const n = shownNodes.find((x) => x.id === pid);
      expect(n, '边界父节点必须在 shown 里: ' + pid).toBeTruthy();
      expect(n.expanded).toBe(false);
      expect(n.children).toBeUndefined();
    }
  });

  it('rest 里的子树完整（深层节点一个不少）', () => {
    const tree = makeTree(4, 2);           // 31 个
    const r = splitTree(tree, 2);
    expect(r.shownNodes).toBe(3);          // 根 + 2 个孩子
    expect(r.rest.length).toBe(2);         // 两个边界父
    for (const item of r.rest) {
      expect(item.kids.length).toBe(2);
      for (const kid of item.kids) expect(count(kid)).toBe(7);   // 每棵子树 1+2+4
    }
  });

  it('不改入参（原树不被就地改写）', () => {
    const tree = makeTree(3, 2);
    const before = JSON.stringify(tree);
    splitTree(tree, 2);
    expect(JSON.stringify(tree)).toBe(before);
  });

  it('空树 / 单节点：全部进 shown，rest 为空', () => {
    const single = { data: { id: 'r', topic: 'root' } };
    const r = splitTree(single, 2);
    expect(r.shownNodes).toBe(1);
    expect(r.rest.length).toBe(0);
    expect(r.shown.data.children).toBeUndefined();
  });

  it('depth=1：只有根留下，孩子全部进 rest', () => {
    const tree = makeTree(2, 3);           // 1 + 3 + 9
    const r = splitTree(tree, 1);
    expect(r.shownNodes).toBe(1);
    expect(r.rest.length).toBe(1);
    expect(r.rest[0].pid).toBe(tree.data.id);
    expect(r.restNodes).toBe(12);
  });
});
