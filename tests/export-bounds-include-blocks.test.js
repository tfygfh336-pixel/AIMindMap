/* ============================================================
 * tests/export-bounds-include-blocks.test.js —— **P2/M5 的静态判据**
 * ------------------------------------------------------------
 * M5 要求"export-image 算块高度不裁切"。这条能力只有一个实现：
 * `renderer/app-view.js` 的 `exportTreeBounds()` —— 它的量尺选择器必须**同时包含节点与块**
 * （`jmnode, .mm-embed-block`），否则块比节点低出去的那一截会被裁掉（块是绝对定位、超出节点盒）。
 * 真帧读数（`blocks=1`、`bbox 下沿=1860` vs `块下沿=620` ⇒ 包住）在 `.review/20261106-P2画布/`；
 * 这里钉住"实现不许退化"：
 *   ① 量尺的选择器里必须有 `.mm-embed-block`；
 *   ② `main.js` 的导出**优先用渲染层这份唯一实现**（不是自己另算一份）。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8');
const VIEW = read('renderer/app-view.js');
const MAIN = read('main.js');

describe('导出量尺把块算进去（P2/M5）', () => {
  it('exportTreeBounds 的集合选择器包含块元素', () => {
    const at = VIEW.indexOf('function exportTreeBounds()');
    expect(at).toBeGreaterThan(-1);
    const body = VIEW.slice(at, at + 1400);
    expect(body).toMatch(/jmnode,\s*\.mm-embed-block/);
  });

  it('量尺会把块单独立账（blocks 计数），空集不静默成 0×0', () => {
    const at = VIEW.indexOf('function exportTreeBounds()');
    const body = VIEW.slice(at, at + 1400);
    expect(body).toContain('blocks');
    expect(body).toContain("ok: false");
  });

  it('main.js 的导出优先用渲染层这份唯一实现', () => {
    /* 整份文件里找那处**真正的调用**（别只截一处窗口：注释里也会出现这个名字） */
    expect(MAIN).toMatch(/typeof window\.MM\.exportTreeBounds === 'function'/);
    expect(MAIN).toMatch(/window\.MM\.exportTreeBounds\(\)/);
  });
});
