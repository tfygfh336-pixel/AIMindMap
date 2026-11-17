
/* 纯函数单测：画布盒子分离求解器（src/deoverlap.js）—— 断言"求解后重叠面积 = 0" */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { solve, stats } = require('../src/deoverlap.js');

function mk(list) { return list.map((b) => ({ x: b[0], y: b[1], w: b[2], h: b[3], dir: b[4] || 0 })); }
function apply(boxes, offs) { return boxes.map((b, i) => ({ x: b.x, y: b.y + offs[i], w: b.w, h: b.h, dir: b.dir })); }

describe('deoverlap.solve —— 求解后必须零重叠', () => {
  it('基础：三个同列盒子完全叠在一起 ⇒ 分开且零重叠', () => {
    const bs = mk([[0, 0, 200, 100], [0, 0, 200, 100], [0, 0, 200, 100]]);
    const r = solve(bs, { gap: 8 });
    const after = apply(bs, r.offsets);
    expect(r.converged).toBe(true);
    expect(stats(after).pairs).toBe(0);
    // 顺序保留：y 递增，且首尾间隙 = gap
    const ys = after.map((b) => b.y).sort((a, b) => a - b);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(108 - 0.01);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(108 - 0.01);
  });

  it('极端：一个 900px 高的超大块夹在若干 40px 小节点中间', () => {
    const bs = mk([[0, 0, 200, 40], [0, 20, 200, 900], [0, 40, 200, 40], [0, 60, 200, 40]]);
    const r = solve(bs, { gap: 8 });
    const after = apply(bs, r.offsets);
    expect(stats(after).pairs).toBe(0);
  });

  it('超长文本：宽度差异极大（80px 与 1400px）也不能相交', () => {
    const bs = mk([[0, 0, 1400, 40], [0, 10, 80, 40], [0, 20, 1400, 60], [0, 30, 80, 40]]);
    const r = solve(bs, { gap: 8 });
    expect(stats(apply(bs, r.offsets)).pairs).toBe(0);
  });

  it('左右两侧互不影响（dir 分组）：左侧推不影响右侧 y', () => {
    const bs = mk([[0, 0, 200, 100, -1], [0, 0, 200, 100, -1], [400, 0, 200, 100, 1], [400, 0, 200, 100, 1]]);
    const r = solve(bs, { gap: 8 });
    const after = apply(bs, r.offsets);
    expect(stats(after).pairs).toBe(0);
    expect(after[2].y).toBe(0);
    expect(after[3].y).toBeGreaterThan(0);
  });

  it('已无重叠 ⇒ 一个都不动（幂等）', () => {
    const bs = mk([[0, 0, 100, 40], [0, 100, 100, 40], [0, 200, 100, 40]]);
    const r = solve(bs, { gap: 8 });
    expect(r.passes).toBe(0);
    expect(r.offsets.every((v) => v === 0)).toBe(true);
  });

  it('压测：120 个随机盒子（含 0 高度/超大块）求解后零重叠', () => {
    let seed = 42;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const bs = [];
    for (let i = 0; i < 120; i++) {
      const big = i % 17 === 0;
      bs.push({ x: Math.round(rnd() * 3) * 300, y: Math.round(rnd() * 400), w: big ? 900 : 120 + Math.round(rnd() * 200), h: big ? 600 : 30 + Math.round(rnd() * 60), dir: i % 2 ? 1 : -1 });
    }
    const r = solve(bs, { gap: 8 });
    expect(r.converged).toBe(true);
    expect(stats(apply(bs, r.offsets)).pairs).toBe(0);
  });
});
