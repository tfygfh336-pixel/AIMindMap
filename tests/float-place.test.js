/* tests/float-place.test.js —— 【tmwnaiy9s】悬浮栏定位口径（纯函数，不起界面）
 * 老板口径：①贴在锚点上方 ②展开向上 ③撞边翻面（上下 + 左右）④不许抖（防抖靠 prevSide）
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { placeFloat, EDGE, GAP } = require('../src/float-place.js');

const VP = { top: 0, left: 0, right: 1200, bottom: 800 };
const SIZE = { w: 160, h: 32 };

describe('① 默认贴在锚点上方（留 GAP）', () => {
  it('空间足够 ⇒ side=above，top = 锚点顶 - gap - 高', () => {
    const r = placeFloat({ anchor: { x: 500, y: 400, w: 120, h: 40 }, size: SIZE, viewport: VP });
    expect(r.side).toBe('above');
    expect(r.top).toBe(400 - GAP - SIZE.h);
    expect(r.gap).toBe(GAP);
  });
});

describe('③ 撞上方边缘 ⇒ 自动翻到下方', () => {
  it('锚点贴着顶部（y=10）⇒ side=below', () => {
    const r = placeFloat({ anchor: { x: 500, y: 10, w: 120, h: 40 }, size: SIZE, viewport: VP });
    expect(r.side).toBe('below');
    expect(r.top).toBe(10 + 40 + GAP);
  });
});

describe('④ 防抖：上一侧放得下就留在原侧（不来回翻）', () => {
  it('prevSide=below 且下方放得下 ⇒ 即使上方也放得下，仍留 below', () => {
    const r = placeFloat({ anchor: { x: 500, y: 400, w: 120, h: 40 }, size: SIZE, viewport: VP, prevSide: 'below' });
    expect(r.side).toBe('below');
  });
  it('prevSide=below 但下方放不下、上方放得下 ⇒ 翻到 above（该翻就翻）', () => {
    const r = placeFloat({ anchor: { x: 500, y: 760, w: 120, h: 30 }, size: SIZE, viewport: VP, prevSide: 'below' });
    expect(r.side).toBe('above');
  });
});

describe('③ 左右边缘：不出窗口（靠右就向左对齐）', () => {
  it('锚点贴右边缘 ⇒ left 被夹进视口', () => {
    const r = placeFloat({ anchor: { x: 1180, y: 400, w: 20, h: 30 }, size: SIZE, viewport: VP });
    expect(r.left + SIZE.w).toBeLessThanOrEqual(VP.right - EDGE + 0.5);
    expect(r.clampedX).toBe(true);
  });
  it('锚点贴左边缘 ⇒ left 不小于 8', () => {
    const r = placeFloat({ anchor: { x: 0, y: 400, w: 20, h: 30 }, size: SIZE, viewport: VP });
    expect(r.left).toBeGreaterThanOrEqual(EDGE);
    expect(r.clampedX).toBe(true);
  });
});

describe('尺寸变大（展开）也要重新避让', () => {
  it('展开后更高 ⇒ 上方放不下就翻到下方', () => {
    const small = placeFloat({ anchor: { x: 500, y: 300, w: 120, h: 40 }, size: { w: 160, h: 32 }, viewport: VP });
    const big = placeFloat({ anchor: { x: 500, y: 300, w: 120, h: 40 }, size: { w: 420, h: 400 }, viewport: VP, prevSide: small.side });
    expect(small.side).toBe('above');
    expect(big.side).toBe('below');
    expect(big.top).toBeGreaterThan(0);
  });
});

/* ── 【tmwnfbpiu】"整体上移 1.5 × 自身高度"这条口径（用 placeFloat 的 gap 表达） ──
 * 老板原话：「悬浮出现的位置整体上移一点五个它现在高度的距离」。
 * 上移后撞到顶边仍必须翻到下方 ⇒ 与既有避让不冲突。
 */
describe('上移 1.5×高度：位置更高，但撞顶仍翻面（tmwnfbpiu）', () => {
  const anchor = { x: 500, y: 400, w: 120, h: 40 };
  const size = { w: 160, h: 32 };
  const plain = placeFloat({ anchor, size, viewport: VP, gap: 8 });
  const lifted = placeFloat({ anchor, size, viewport: VP, gap: 8 + Math.round(size.h * 1.5) });
  it('同一锚点：上移版比原版高 1.5×高度（贴得更靠上）', () => {
    expect(plain.top - lifted.top).toBe(Math.round(size.h * 1.5));
    expect(lifted.side).toBe('above');
  });
  it('上移后上方放不下 ⇒ 仍然翻到下方（既有避让不丢）', () => {
    const r = placeFloat({ anchor: { x: 500, y: 60, w: 120, h: 40 }, size: size,
      viewport: VP, gap: 8 + Math.round(size.h * 1.5) });
    expect(r.side).toBe('below');
    expect(r.top).toBeGreaterThan(0);
  });
});
