/* ============================================================
 * tests/export-block-bounds.test.js —— 导出量尺必须**算上内嵌块**（卡 tmw4x7y4s）
 * ------------------------------------------------------------
 * 缺陷（老板实测）：`--export-image` 求整树包围盒时只并集 `jmnode` 的 rect，而内嵌块
 * `.mm-embed-block` 是 `position:absolute` 挂在 `jmnode.mm-embed-host`（overflow:visible）上，
 * **不在 jmnode 的盒子里** ⇒ 块伸出去的部分量不到 ⇒ 893×250 右边被切。
 *
 * 这里守的是**接线**（不是像素）：① 渲染层提供唯一实现 MM.exportTreeBounds 且并集选择器含块；
 * ② main.js 的量尺脚本**优先**调它（没有才退回旧的 jmnode-only 量法）；
 * ③ 结果里带 blocks 读数、超上限时打印警告（不静默裁）。
 * 像素级的真读数由 `SMOKE_ONLY=57`（导出冒烟）与 `--export-image` 真跑给，需 Electron。
 * ============================================================ */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const VIEW = fs.readFileSync(path.join(ROOT, 'renderer', 'app-view.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');

describe('导出量尺：内嵌块参与尺寸计算', () => {
  it('渲染层有唯一实现 MM.exportTreeBounds，且并集里含 .mm-embed-block', () => {
    expect(VIEW).toContain('function exportTreeBounds()');
    expect(VIEW).toContain('MM.exportTreeBounds = exportTreeBounds');
    expect(VIEW).toContain('.mm-embed-block');            // 四类块共用一个类名（chart/svg/layered/ui）
    expect(VIEW).toMatch(/const SEL = 'jmnode, \.mm-embed-block';/);   // 并集选择器只有一处
    expect(VIEW).toContain('querySelectorAll(SEL)');
  });

  it('main.js 的量尺脚本**优先**调 MM.exportTreeBounds（没有才退回 jmnode-only）', () => {
    const i = MAIN.indexOf('function exportMeasureScript()');
    expect(i).toBeGreaterThan(0);
    const seg = MAIN.slice(i, i + 1600);
    expect(seg).toContain('window.MM.exportTreeBounds');
    /* 顺序：优先调它，然后才是旧的 jmnode 量法 —— 反了就等于没改 */
    expect(seg.indexOf('window.MM.exportTreeBounds')).toBeLessThan(seg.indexOf("querySelectorAll('jmnode')"));
  });

  it('结果带 blocks 读数；触到上限时打印警告（不静默裁）', () => {
    expect(MAIN).toContain('blocks: (typeof m.blocks');
    expect(MAIN).toContain('导出尺寸超过上限');
    expect(MAIN).toContain('clipped=true，超出部分**没有**进图');
  });
});
