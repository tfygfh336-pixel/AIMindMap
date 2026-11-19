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
