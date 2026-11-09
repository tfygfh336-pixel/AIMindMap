/* ============================================================
 * tests/highlight-model.test.js — 「高亮哪些 / 虚化哪些」纯逻辑（`src/highlight-model.js`）
 * ------------------------------------------------------------
 * 判据口径：**期望值手算**，不调产品里的第二个函数。
 * 这一份存在的理由（F-018 第一步）：同一件事原先在 renderer 两份实现里各判一次；
 * 现在判定只在这里，写 DOM 只在 `renderer/highlight.js`，两个视图都只是薄调用。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import { normalizeIds, partition } from '../src/highlight-model.js';

describe('A. normalizeIds：去空、trim、保序去重', () => {
  it('A1 逗号/空白分隔的字符串', () => {
    expect(normalizeIds(' a, b ,,c ')).toEqual(['a', 'b', 'c']);
    expect(normalizeIds('a b\na')).toEqual(['a', 'b']);
  });

  it('A2 数组（含 null / 空串 / 重复），保序', () => {
    expect(normalizeIds(['b', null, '', 'a', 'b'])).toEqual(['b', 'a']);
  });

  it('A3 空输入 ⇒ 空数组（不返回 [null] 之类的脏值）', () => {
    expect(normalizeIds('')).toEqual([]);
    expect(normalizeIds(null)).toEqual([]);
    expect(normalizeIds(undefined)).toEqual([]);
  });
});

describe('B. partition：亮 / 暗 / 不存在', () => {
  it('B1 三个集合互不重叠，顺序稳定', () => {
    const r = partition(['n1', 'n2', 'n3', 'n4'], ['n4', 'n1', 'zz']);
    expect(r.hit).toEqual(['n4', 'n1']);      // 保持**目标**顺序
    expect(r.dim).toEqual(['n2', 'n3']);      // 保持**画布**顺序
    expect(r.unknown).toEqual(['zz']);        // 不静默吞
  });

  it('B2 全部点名 ⇒ 没有 dim；一个都不在画布 ⇒ 全是 dim + unknown', () => {
    expect(partition(['a', 'b'], ['a', 'b']).dim).toEqual([]);
    const r = partition(['a'], ['x', 'y']);
    expect(r.hit).toEqual([]);
    expect(r.dim).toEqual(['a']);
    expect(r.unknown).toEqual(['x', 'y']);
  });

  it('B3 同一份输入两次 ⇒ 逐项相同（纯函数）', () => {
    const a = partition(['n1', 'n2'], ['n2', 'zz']);
    const b = partition(['n1', 'n2'], ['n2', 'zz']);
    expect(b).toEqual(a);
  });
});
