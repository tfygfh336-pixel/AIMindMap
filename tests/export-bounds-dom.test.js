/* ============================================================
 * tests/export-bounds-dom.test.js —— 用**真代码 + 假 DOM** 证明"块进了并集"（卡 tmw4x7y4s）
 * ------------------------------------------------------------
 * 为什么这么测：`MM.exportTreeBounds()` 住在 renderer/app-view.js 里（浏览器全局），
 * 起不了 Electron 就没法真跑——但它是**纯几何**：读一组元素的 rect 求并集。
 * 所以这里把**那个函数体**从源文件里取出来，喂一套假 DOM（jmnode + .mm-embed-block）跑，
 * 断言：① 只给 jmnode 时的包围盒；② 加上块之后包围盒**必须变大**（右边/底边被块顶出去）；
 * ③ blocks 计数正确。这就是"修好裁切"在几何层的真判据（像素级另由导出冒烟给）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'renderer', 'app-view.js'), 'utf8');

/** 从源文件里抠出 exportTreeBounds 的函数体（到下一个同缩进的 `}` 为止） */
function extractFn() {
  const start = SRC.indexOf('  function exportTreeBounds() {');
  expect(start).toBeGreaterThan(0);
  const end = SRC.indexOf('\n  }\n', start);
  expect(end).toBeGreaterThan(start);
  return SRC.slice(start, end + 4);
}

/** 假元素：rect + 可见性 + classList */
function el(rect, cls) {
  return {
    getClientRects: () => [rect],
    getBoundingClientRect: () => rect,
    classList: { contains: (c) => (cls || []).indexOf(c) >= 0 },
    getAttribute: () => null
  };
}
function panelOf(children) {
  return { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
    querySelectorAll: () => children };
}

/** 在沙箱里跑真函数：给它 state / window / getPanState */
function runBounds(children) {
  const body = extractFn();
  const factory = new Function('state', 'window', 'getPanState', body + '\n    return exportTreeBounds();');
  const state = { jm: { view: { e_panel: panelOf(children) } } };
  const win = { innerWidth: 1200, innerHeight: 800 };
  return factory(state, win, () => ({ s: 1 }));
}

describe('exportTreeBounds：块必须参与并集（真函数 + 假 DOM）', () => {
  it('只有节点盒时，包围盒 = 节点盒的并集', () => {
    const nodes = [el({ left: 100, top: 100, right: 300, bottom: 150, width: 200, height: 50 })];
    const r = runBounds(nodes);
    expect(r.ok).toBe(true);
    expect(r.bbox).toEqual({ x: 100, y: 100, w: 200, h: 50 });
    expect(r.blocks).toBe(0);
  });

  it('块顶出节点盒右侧/底部 ⇒ 包围盒必须跟着变大（这就是 893×250 被切的那块）', () => {
    const nodes = [el({ left: 100, top: 100, right: 300, bottom: 150, width: 200, height: 50 })];
    /* 一个居中溢出到节点右下方的块：右边界 900、下边界 620 */
    const block = el({ left: 120, top: 120, right: 900, bottom: 620, width: 780, height: 500 }, ['mm-embed-block']);
    const withBlock = runBounds(nodes.concat([block]));
    expect(withBlock.ok).toBe(true);
    expect(withBlock.blocks).toBe(1);
    expect(withBlock.bbox.x).toBe(100);
    expect(withBlock.bbox.y).toBe(100);
    expect(withBlock.bbox.w).toBe(800);            // 900 - 100：块把右边顶出去 600px
    expect(withBlock.bbox.h).toBe(520);            // 620 - 100：块把下边顶出去 470px
    /* 与"只量节点"对照：不并块 = 200×50（正是被裁的那一档） */
    const onlyNodes = runBounds(nodes);
    expect(onlyNodes.bbox.w).toBe(200);
    expect(onlyNodes.bbox.h).toBe(50);
  });

  it('四类块（chart/svg/layered/ui 共用 .mm-embed-block）全部计入 blocks', () => {
    const nodes = [el({ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 })];
    const blocks = ['chart', 'svg', 'layered', 'ui'].map((k, i) =>
      el({ left: 0, top: 100 * i, right: 400, bottom: 100 * i + 60, width: 400, height: 60 }, ['mm-embed-block', 'mm-embed-' + k]));
    const r = runBounds(nodes.concat(blocks));
    expect(r.blocks).toBe(4);
    expect(r.bbox.h).toBe(360);                    // 底边到 360（最后一块 300+60）
  });
});
