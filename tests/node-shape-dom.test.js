/* ============================================================
 * tests/node-shape-dom.test.js — 「形状贴 DOM」的行为判据（2026-11-05 · 地基三步第①步的读数）
 * ------------------------------------------------------------
 * 验收标准原话是「形状贴 DOM 抽成共用模块后，主窗行为零变化（**同类名同属性**、单测通过数不变、
 * 旧实现只剩一处）」。后两条 `tests/node-visual-css.test.js` 已经守着（结构锁），
 * **"同类名同属性"这一条没有任何运行时判据** —— 抽出去的时候把类名拼错一个字母、或者把
 * `data-mm-shape` 从"缺省不写"改成"写成 rect"，界面看起来都正常，只有几何/收据在别处悄悄变。
 * ⇒ 这里给 `applyShapeToEl` 一个**假元素**（只实现 classList / getAttribute / setAttribute /
 *   removeAttribute），逐条钉住"写什么、写几个字节、第二遍还写不写"。
 *
 * 为什么用 `new Function('window', src)` 而不是 import：`renderer/node-shape.js` 是 IIFE
 * （`const MM = window.MM || …`），node 里 require 不了 —— 与 `.review/20261105-小窗块渲染/selftest.js` 同一做法。
 * 判据只喂**真文件**：形状清单与类名映射来自 `render-receipt.js` 自己，不手抄一份（抄了就会与实现一起错）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 把 `renderer/` 下的 IIFE 装进一个假 window（只给 node-shape.js 用得到的那些）。 */
function loadRenderer(files) {
  const window = {};
  const document = { getElementById: () => null };
  files.forEach((rel) => {
    const src = fs.readFileSync(path.join(ROOT, 'renderer', rel), 'utf8');
    new Function('window', 'document', src)(window, document);
  });
  return window.MM;
}

/** 假 `jmnode`：只实现 applyShapeToEl 真的会碰的那几个成员，并数**写操作**次数。 */
function fakeEl() {
  const cls = new Set();
  const attrs = new Map();
  let writes = 0;
  return {
    classList: {
      add(c) { writes += 1; cls.add(c); },
      remove(c) { writes += 1; cls.delete(c); },
      contains(c) { return cls.has(c); }
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    setAttribute(k, v) { writes += 1; attrs.set(k, String(v)); },
    removeAttribute(k) { writes += 1; attrs.delete(k); },
    _classes: cls,
    _attrs: attrs,
    _writes() { return writes; },
    _reset() { writes = 0; }
  };
}

const MM = loadRenderer(['render-receipt.js', 'node-shape.js']);

describe('形状贴 DOM：类名与属性（抽成共用模块后必须与抽取前逐项相同）', () => {
  it('diamond ⇒ 类 `mm-shape-diamond` + `data-mm-shape="diamond"`，返回"改过"', () => {
    const el = fakeEl();
    expect(MM.applyShapeToEl(el, 'diamond')).toBe(1);
    expect(el._classes.has('mm-shape-diamond')).toBe(true);
    expect(el._classes.has('mm-shape-round')).toBe(false);
    expect(el._attrs.get('data-mm-shape')).toBe('diamond');
  });

  it('round ⇒ 类 `mm-shape-round` + `data-mm-shape="round"`', () => {
    const el = fakeEl();
    expect(MM.applyShapeToEl(el, 'round')).toBe(1);
    expect(el._classes.has('mm-shape-round')).toBe(true);
    expect(el._attrs.get('data-mm-shape')).toBe('round');
  });

  it('rect（缺省档）⇒ 两个类都不在、`data-mm-shape` **不写键**（读回来按"没有 = rect"归一）', () => {
    const el = fakeEl();
    el._classes.add('mm-shape-diamond');           // 先制造"原来是菱形"
    expect(MM.applyShapeToEl(el, 'rect')).toBe(1);
    expect(el._classes.size).toBe(0);
    expect(el._attrs.has('data-mm-shape')).toBe(false);
  });

  it('**幂等**：同一个形状贴第二遍，一次 DOM 写操作都不做（重排/拖动会反复调到）', () => {
    const el = fakeEl();
    MM.applyShapeToEl(el, 'diamond');
    el._reset();
    expect(MM.applyShapeToEl(el, 'diamond')).toBe(0);
    expect(el._writes()).toBe(0);
  });

  it('换形状：旧类去掉、新类加上、属性跟着改（不是"加一个再留一个"）', () => {
    const el = fakeEl();
    MM.applyShapeToEl(el, 'diamond');
    expect(MM.applyShapeToEl(el, 'round')).toBe(1);
    expect(el._classes.has('mm-shape-diamond')).toBe(false);
    expect(el._classes.has('mm-shape-round')).toBe(true);
    expect(el._attrs.get('data-mm-shape')).toBe('round');
  });

  it('类名映射只有一个来源：本模块用的类名 === `MM.shapeClass()` 给的（不自己拼字符串）', () => {
    ['rect', 'diamond', 'round', 'circle'].forEach((s) => {
      const el = fakeEl();
      MM.applyShapeToEl(el, s);
      const want = MM.shapeClass(s);
      const got = ['mm-shape-diamond', 'mm-shape-round', 'mm-shape-circle'].filter((c) => el._classes.has(c)).join(',');
      expect(got).toBe(want || '');
    });
  });

  it('形状清单读的是 `render-receipt.js` 那一份（不在这里再列一遍）', () => {
    expect(Array.isArray(MM.NODE_SHAPES)).toBe(true);
    expect(MM.NODE_SHAPES).toEqual(['rect', 'diamond', 'round', 'circle']);   // 【tmwbq26ss】加第 4 档圆
  });
});
