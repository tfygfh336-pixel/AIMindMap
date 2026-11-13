/* tests/float-panel-metrics.test.js —— 卡 tmwemsexx：悬浮面板宽度与拖动块尺寸（纯函数）
 * ------------------------------------------------------------
 * 5 条投诉对应 5 组断言：
 *   B1-a 拖到边上缩窄 → 拖回原位 ⇒ 宽度必须恢复成 userW
 *   B1-c 离边很远 ⇒ 一点都不许缩（overflow = 0）
 *   B1-b 拖动块尺寸是台账常量，不随面板当前宽/高变
 *   B1-d 缩窄有下限，且右缘永不超过可用宽（折叠按钮才不会被挤出去）
 *   B1-e 折叠→展开 后拖动块尺寸**与折叠前完全一致**（不许变大）
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { handleSize, panelWidth, HANDLE } = require('../src/float-panel-metrics.js');

const AVAIL = 1400;      // 可用宽（pageWidth − 24 边距）
const USER_W = 920;      // 选项栏默认宽
const MIN_W = 320;       // 内容最小宽

describe('B1-a 缩窄后拖回 ⇒ 宽度恢复', () => {
  it('left=0 ⇒ 920；拖到 right 边界 left=1000 ⇒ 缩；再拖回 left=0 ⇒ 又是 920', () => {
    const home = panelWidth({ userW: USER_W, avail: AVAIL, left: 0, minW: MIN_W });
    expect(home.width).toBe(920);
    expect(home.overflow).toBe(0);

    const atEdge = panelWidth({ userW: USER_W, avail: AVAIL, left: 1000, minW: MIN_W });
    expect(atEdge.overflow).toBe(520);           // 1000 + 920 − 1400
    expect(atEdge.width).toBe(400);              // 920 − 520

    const back = panelWidth({ userW: USER_W, avail: AVAIL, left: 0, minW: MIN_W });
    expect(back.width).toBe(920);                // 恢复
  });
});

describe('B1-c 离边很远 ⇒ 一点不缩', () => {
  it('left=0/100/300/479 时 overflow 全为 0（479+920=1399 ≤ 1400）', () => {
    [0, 100, 300, 479].forEach((left) => {
      const r = panelWidth({ userW: USER_W, avail: AVAIL, left, minW: MIN_W });
      expect(r.overflow).toBe(0);
      expect(r.width).toBe(USER_W);
    });
    /* 只差 1px 才出界时才开始缩，且只缩 1px */
    const r480 = panelWidth({ userW: USER_W, avail: AVAIL, left: 480, minW: MIN_W });
    expect(r480.overflow).toBe(0);               // 480+920 = 1400 ⇒ 恰好贴边，不算出界
    const r481 = panelWidth({ userW: USER_W, avail: AVAIL, left: 481, minW: MIN_W });
    expect(r481.overflow).toBe(1);
    expect(r481.width).toBe(919);
  });
});

describe('B1-b 拖动块尺寸是常量台账（与面板宽度无关）', () => {
  it('选项栏展开 32×24、折叠 24×24（卡 tmweupeia）', () => {
    expect(handleSize('toolbar', false)).toEqual({ w: 32, h: 24 });
    expect(handleSize('toolbar', true)).toEqual({ w: 24, h: 24 });
  });
  it('画布工具栏那一侧只验结构（尺寸由卡 tmweupiag 决定，别在这里钉死）', () => {
    var e = handleSize('drawbar', false), c = handleSize('drawbar', true);
    expect(e.w).toBeGreaterThan(0); expect(e.h).toBeGreaterThan(0);
    expect(c.w).toBeLessThanOrEqual(e.w); expect(c.h).toBeLessThanOrEqual(e.h);
  });
  it('未知类型回落选项栏口径（不会出现 0×0）', () => {
    expect(handleSize('nope', false)).toEqual(handleSize('toolbar', false));
  });
});

describe('B1-d 缩窄有下限，右缘不越界', () => {
  it('拖到最右 ⇒ 宽度夹到 minW，right ≤ avail', () => {
    const r = panelWidth({ userW: USER_W, avail: AVAIL, left: 1300, minW: MIN_W });
    expect(r.width).toBe(MIN_W);
    expect(r.clamped).toBe(true);
    expect(r.right).toBeLessThanOrEqual(AVAIL);
  });
  it('可用宽比 minW 还窄（侧栏拉很宽）⇒ 宽度 = 可用宽，不出现负值', () => {
    const r = panelWidth({ userW: USER_W, avail: 260, left: 0, minW: MIN_W });
    expect(r.width).toBe(260);
    expect(r.right).toBeLessThanOrEqual(260);
  });
});

describe('B1-e 折叠→展开后拖动块尺寸与折叠前一致', () => {
  it('两个面板各走一遍 collapsed → expanded，尺寸回到原值（绝不"变大"）', () => {
    ['toolbar', 'drawbar'].forEach((kind) => {
      const before = handleSize(kind, false);
      const collapsed = handleSize(kind, true);
      const after = handleSize(kind, false);
      expect(after).toEqual(before);
      /* 折叠态"只许小一档"：任一维不变大 */
      expect(collapsed.w).toBeLessThanOrEqual(before.w);
      expect(collapsed.h).toBeLessThanOrEqual(before.h);
    });
  });
  it('台账里每个面板的折叠值都 ≤ 展开值（防止有人把折叠态写得更大）', () => {
    Object.keys(HANDLE).forEach((k) => {
      expect(HANDLE[k].collapsed.w).toBeLessThanOrEqual(HANDLE[k].expanded.w);
      expect(HANDLE[k].collapsed.h).toBeLessThanOrEqual(HANDLE[k].expanded.h);
    });
  });
});
