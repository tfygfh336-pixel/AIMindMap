/* 侧栏浮按钮（➖/❌）命中与几何（卡 tmw8nz6gy）。
 * 源码级钉住三条不变量；真渲染读数在 .review/20261109-侧栏浮按钮/harness/readings.json。 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve('renderer', 'app-core.js'), 'utf8');
const seg = SRC.slice(SRC.indexOf("let fb = document.getElementById('dsh-side-float')"),
  SRC.indexOf("const fab2 = document.getElementById('dsh-restore-fab')"));

describe('侧栏浮按钮：可点 + 不压工具栏', () => {
  it('① 按钮自身接收指针事件（pointer-events:auto），不再靠热区放行', () => {
    expect(seg).toMatch(/pointer-events:auto/);
    expect(seg).not.toMatch(/fb\.style\.pointerEvents\s*=\s*'none'/);
  });

  it('① 热区与按钮同矩形（贴 fbr 的 left/top/width/height）', () => {
    expect(seg).toMatch(/zone3\.style\.left\s*=\s*Math\.round\(fbr\.left\)/);
    expect(seg).toMatch(/zone3\.style\.width\s*=\s*Math\.round\(fbr\.width\)/);
  });

  it('② 顶边按 toolbar 底边现算（相交面积为 0 的前提）', () => {
    expect(seg).toMatch(/getElementById\('toolbar'\)/);
    expect(seg).toMatch(/fb\.style\.top\s*=\s*Math\.round\(tbBottom \+ 6\)/);
  });
});
