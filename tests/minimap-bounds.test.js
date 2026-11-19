/* ============================================================
 * tests/minimap-bounds.test.js —— 卡 tmwdq70ww：小地图"内容范围 + 定标"纯函数判据
 * ------------------------------------------------------------
 * 为什么用单测而不是真帧：这台机器的探针实例今晚系统性起不来（comnet 5956 节点一开就把
 * renderer 顶满、CDP 永不响应），而这条算法的错**每次都能复现**，正是纯函数该钉住的。
 *
 * 三组断言（与卡面一一对应）：
 *   ① 已挂载 3 + pending 5953（合 5956）⇒ bounds 必须**覆盖全树**：宽或高 > 视口世界尺寸
 *   ② 全挂载（pending 0）⇒ bounds 与"只算已挂载"完全一致（说明没有回归）
 *   ③ pending 0 且节点极少 ⇒ bounds 很小，此时才允许 wantScale 兜底（且框不铺满）
 * 另加：561 节点项目下 ratioW ∈ [0.05, 0.85]（框按视口定标 + 缩略图能看全树）
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { panelZIndex, pushVisible, computeContentBounds, computeScale, viewportBoxRatio } = require('../src/minimap-bounds.js');

/* 视口世界尺寸：面板 1049×876（comnet/学习链路 探针实测），zoom=1 ⇒ 世界尺寸相同 */
const VW = 1049, VH = 876;
/* 缩略图：canvas 显示 200×144，缓冲 208×150（与渲染层一致） */
const CANVAS = { W: 208, H: 150, canvasW: 200, canvasH: 144, vwWorld: VW, vhWorld: VH };

/** 造一个 pending 树：p 个父、每父 1 个孩子（够用；countPendingNodes 会递归数） */
function makePending(n) {
  const out = {};
  for (let i = 0; i < n; i++) out['p' + i] = [{ id: 'c' + i, topic: 't' }];
  return out;
}

/** 造 nodes：m 个矩形按**分层网格**铺（更接近真实导图：宽 12 列、行距 90） */
function makeNodes(m, w = 140, h = 40) {
  const nodes = [];
  const COLS = 12;
  for (let i = 0; i < m; i++) nodes.push({ x: (i % COLS) * (w + 60), y: Math.floor(i / COLS) * 90, w, h });
  return nodes;
}

describe('① 懒挂载：bounds 必须覆盖全树（不能只算已挂载）', () => {
  it('已挂载 3 + pending 5953 ⇒ 范围远大于视口世界尺寸（1049×876）', () => {
    const nodes = makeNodes(3);          // 3 个已挂载
    const pending = makePending(5953);   // 5953 个未挂载
    const b = computeContentBounds(nodes, pending);
    expect(b.mountedCount).toBe(3);
    expect(b.pendingCount).toBe(5953);
    expect(b.estimated).toBe(true);
    /* 关键判据：宽或高 > 视口世界尺寸 ⇒ 框不可能"铺满" */
    expect(Math.max(b.width, b.height)).toBeGreaterThan(Math.max(VW, VH));
    /* 并且比"只算已挂载"显著更大（估算按行增长，所以看长边） */
    const onlyMounted = computeContentBounds(nodes, null);
    expect(Math.max(b.width, b.height)).toBeGreaterThan(Math.max(onlyMounted.width, onlyMounted.height) * 5);
  });
});

describe('② 全挂载：与"只算已挂载"完全一致（无回归）', () => {
  it('pending 为 0 ⇒ bounds 逐字段等于只算已挂载的结果', () => {
    const nodes = makeNodes(40);
    const a = computeContentBounds(nodes, null);
    const b = computeContentBounds(nodes, {});
    expect(b).toEqual(a);
    expect(b.estimated).toBe(false);
    expect(b.pendingCount).toBe(0);
    expect(b.mountedCount).toBe(40);
  });
});

describe('③ 极少节点 + 无 pending：此时才允许 wantScale 兜底（且框不铺满）', () => {
  it('3 个节点 ⇒ 内容小于视口 ⇒ 采用 wantScale，ratioW ≈ 0.6（不是 1）', () => {
    const b = computeContentBounds(makeNodes(3), null);
    const s = computeScale({ ...CANVAS, content: b });
    expect(s.source).toContain('want');
    const r = viewportBoxRatio({ ...CANVAS, content: b });
    expect(r.ratioW).toBeGreaterThan(0.4);
    expect(r.ratioW).toBeLessThan(0.85);
  });
});

describe('④ 561 节点项目：框按视口定标 ∈ [0.05, 0.85]，且 zoom 1→2 框变小', () => {
  it('学习链路-7书（561 节点，全部挂载）⇒ ratioW 落在区间内且随缩放变小', () => {
    const nodes = makeNodes(561);                 // 一行的极端排布；真实布局更矮，结论同向
    const b = computeContentBounds(nodes, null);
    const r1 = viewportBoxRatio({ ...CANVAS, content: b });
    expect(r1.ratioW).toBeGreaterThanOrEqual(0.05);
    expect(r1.ratioW).toBeLessThanOrEqual(0.85);
    /* zoom 2 ⇒ 视口世界尺寸减半 ⇒ 框应变小（严格小于） */
    const r2 = viewportBoxRatio({ ...CANVAS, content: b, vwWorld: VW / 2, vhWorld: VH / 2 });
    expect(r2.ratioW).toBeLessThan(r1.ratioW);
  });
});

describe('⑤ 定标口径：内容大用 fitScale、内容小用 wantScale（两条互斥）', () => {
  it('内容 20000×15000 ⇒ source=fit，且 scale=fitScale', () => {
    const s = computeScale({ ...CANVAS, content: { width: 20000, height: 15000 } });
    expect(s.source).toContain('fit');
    expect(s.scale).toBeCloseTo(s.fitScale, 10);
  });
  it('内容 600×400（小于视口）⇒ source=want，且 scale=wantScale', () => {
    const s = computeScale({ ...CANVAS, content: { width: 600, height: 400 } });
    expect(s.source).toContain('want');
    expect(s.scale).toBeCloseTo(s.wantScale, 10);
  });
});

/* ── 【tmwn4eko1】小地图"要不要推这个节点"的判据（必须跟主画布真实状态走） ──
 * 这条 bug 的现象：小地图永远显示"全部展开"，一动滚轮又变回来。
 * 根因：判可见性时"查不到元素就照推"，而被视口裁剪摘掉（removeChild）的节点
 *       `document.querySelector` 查不到 ⇒ 连**收起的**子树也被推给小地图。
 */
describe('pushVisible：折叠/裁剪/未建 的三态判据（tmwn4eko1）', () => {
  it('折叠（display:none）⇒ 不推（哪怕元素还在 DOM 里）', () => {
    expect(pushVisible({ hasEl: true, display: 'none', attached: true, rectCount: 0 })).toBe(false);
  });
  it('被视口裁剪摘掉（不在 DOM）但逻辑可见 ⇒ 照推', () => {
    expect(pushVisible({ hasEl: true, display: '', attached: false, rectCount: 0 })).toBe(true);
  });
  it('压根没建过（pending）⇒ 不推', () => {
    expect(pushVisible({ hasEl: false, display: '', attached: false, rectCount: 0 })).toBe(false);
  });
  it('正常可见 ⇒ 推', () => {
    expect(pushVisible({ hasEl: true, display: 'block', attached: true, rectCount: 1 })).toBe(true);
  });
  it('有盒子但测量为 0（visibility/零尺寸）⇒ 不推', () => {
    expect(pushVisible({ hasEl: true, display: '', attached: true, rectCount: 0 })).toBe(false);
  });
});

/* ── 【tmwn4ijml】压到侧栏上方时用哪档 z-index（决定"看得见 / 看不见"） ──
 * 事实：inFlow 模式下侧栏是页面里的 webview（DOM 抬 z-index 能盖住）；
 *       overlay 模式是原生 WebContentsView（抬多高都盖不住）。
 */
describe('panelZIndex：inFlow / overlay 两档（tmwn4ijml）', () => {
  it('inFlow + 压到侧栏带上 ⇒ 99999（盖住页面内 webview）', () => {
    expect(panelZIndex({ inFlow: true, overSidebar: true })).toBe('99999');
  });
  it('inFlow 但仍在画布内 ⇒ 800（不跟别的浮层抢）', () => {
    expect(panelZIndex({ inFlow: true, overSidebar: false })).toBe('800');
  });
  it('overlay（原生视图）⇒ 永远普通档 20，抬也没用', () => {
    expect(panelZIndex({ inFlow: false, overSidebar: true })).toBe('20');
    expect(panelZIndex({ inFlow: false, overSidebar: false })).toBe('20');
  });
});
