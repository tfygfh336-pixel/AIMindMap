/**
 * tests/graph-wheel-zoom.test.js —— 图形档「Ctrl+滚轮缩放」入口的守卫（2026-11-05）
 *
 * 现场（助理真帧，SMOKE_ONLY=59 己⑦）：`s=1` ⇒ 删掉页脚两颗缩放按钮后，图形档**一个缩放入口都没有**。
 * 根因（读代码定位，不猜）：
 *   `renderer/app-view.js` 的**捕获阶段** `document` wheel 监听会 `preventDefault + stopPropagation`，
 *   而图形档宿主 `#diagram-host` 是 `#mindmap-container` 的子元素（`renderer/index.html:212/235`）
 *   ⇒ 轮子先被它吞掉，`renderer/app-core.js` 宿主上那条「Ctrl/⌘+滚轮 ⇒ diagramZoomAt」永远收不到。
 *
 * 修法：图形档开着时，捕获层**只看不管**（早退、不吞、不缩放树）。
 * 判据（五条，都读源码结构与顺序，不读"看起来修了"）：
 *   ① 早退用的是唯一读数 `MM.diagramActive()`；
 *   ② 早退在 `stopPropagation()` **之前**（顺序错了等于没修）；
 *   ③ 树视图那条缩放仍在（不能为了修图形档把原来的滚轮缩放弄没）；
 *   ④ 宿主那条缩放判据仍在（ctrl/meta + diagramZoomAt），且带 `data-wheel-*` 读数；
 *   ⑤ 判别力：把早退行删掉 ⇒ ② 当场变红（证明这条不是空转）。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const VIEW = fs.readFileSync(path.join(ROOT, 'renderer/app-view.js'), 'utf8');
const CORE = fs.readFileSync(path.join(ROOT, 'renderer/app-core.js'), 'utf8');

const GUARD = 'if (MM.diagramActive && MM.diagramActive()) return;';

/** 图形档早退是否**在** stopPropagation 之前（顺序是判据的一半） */
function guardBeforeSwallow(src) {
  const g = src.indexOf(GUARD);
  const s = src.indexOf('e.stopPropagation();', g >= 0 ? g : 0);
  return g >= 0 && s > g;
}

describe('图形档 Ctrl+滚轮：捕获层不许吞轮子', () => {
  it('① 早退判据是唯一读数 MM.diagramActive()（不另造状态）', () => {
    expect(VIEW).toContain(GUARD);
    expect(VIEW).not.toMatch(/diagramState\.on\s*\)\s*return;/);   // 不在这一层另读内部状态
  });

  it('② 早退在 stopPropagation 之前（顺序错了 = 等于没修）', () => {
    expect(guardBeforeSwallow(VIEW)).toBe(true);
  });

  it('③ 树视图的滚轮缩放仍在（修图形档不许弄丢原来那条）', () => {
    expect(VIEW).toMatch(/zoomViewAt\(px, py, target \/ fdView\.s, 0\.15, 4\)/);
  });

  it('④ 宿主那条缩放判据仍在（ctrl/meta + diagramZoomAt），并带 data-wheel-* 读数', () => {
    expect(CORE).toMatch(/host\.addEventListener\('wheel'/);
    expect(CORE).toMatch(/if \(!e\.ctrlKey && !e\.metaKey\) return;/);
    expect(CORE).toMatch(/diagramZoomAt\(e\.deltaY > 0 \? \(1 \/ 1\.1\) : 1\.1/);
    expect(CORE).toMatch(/dataset\.wheelN/);
    expect(CORE).toMatch(/dataset\.wheelCtrl/);
  });

  it('⑤ 判别力：把早退行删掉 ⇒ ② 当场变红', () => {
    const broken = VIEW.replace(GUARD, '');
    expect(broken).not.toBe(VIEW);
    expect(guardBeforeSwallow(broken)).toBe(false);
  });
});
